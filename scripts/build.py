"""Merge every enabled source into the two files the site reads.

  data/site.json      draw, results, order of play and per-match stats
  data/profiles.json  player profiles (infobox and year-by-year timeline)

Wikipedia gives the draw, results and 3-dart averages. Sportradar, when enabled and
when it has data, adds 180s, 140+, 100+, checkout % and highest checkout.
"""
from __future__ import annotations

import datetime as dt
import re

from common import (DATA, ROUND_KEYS, ROUND_SIZES, UK, iso, load_config, name_key, names_match, now_utc,
                    read_json, slugify, source_enabled, write_json)
import elo as elo_mod

SR_ROUNDS = {"round_of_128": "R1", "round_of_64": "R2", "round_of_32": "R3", "round_of_16": "R4",
             "quarterfinal": "QF", "quarterfinals": "QF", "semifinal": "SF", "semifinals": "SF", "final": "F"}
SR_STATS = {"average_3_darts": "avg", "scores_180s": "n180", "scores_140s_plus": "n140",
            "scores_100s_plus": "n100", "checkout_percentage": "co_pct", "highest_checkout": "co_hi",
            "checkouts_100s_plus": "co_100", "checkouts": "co_n"}


def first_to(config: dict, rnd: str) -> int:
    for r in config["tournament"]["rounds"]:
        if r["key"] == rnd:
            return r["best_of_sets"] // 2 + 1
    return 3


def empty_match(rnd: str, i: int) -> dict:
    return {"id": f"{rnd}-{i + 1}", "round": rnd, "index": i, "p": [None, None], "score": [None, None],
            "winner": None, "status": "tbd", "date": None, "time": None, "sets": None,
            "stats": [{}, {}], "match_no": None}


def build():
    config = load_config()
    players: dict[str, dict] = {}
    by_id: dict[str, dict] = {}
    matches: list[dict] = []
    sources = {}

    def player_id(p: dict | None) -> str | None:
        if not p:
            return None
        pid = slugify(p["name"])
        # Same player under a slightly different spelling: reuse the first id.
        if pid not in players:
            for oid, op in players.items():
                if names_match(op["name"], p["name"]) and op.get("country", "") in ("", p.get("country", ""), None):
                    pid = oid
                    break
        cur = players.setdefault(pid, {"id": pid, "name": p["name"], "country": "", "seed": None, "wiki": ""})
        for k in ("country", "seed", "wiki"):
            if p.get(k) and not cur.get(k):
                cur[k] = p[k]
        return pid

    # ------------------------------------------------ Wikipedia: the skeleton
    wiki_on = source_enabled(config, "wikipedia")
    wiki = read_json(DATA / "wiki" / "tournament.json") if wiki_on else None
    sources["wikipedia"] = {"enabled": wiki_on, "fetched_at": (wiki or {}).get("fetched_at"),
                            "url": (wiki or {}).get("url"), "article": (wiki or {}).get("article")}
    for rnd in ROUND_KEYS:
        for i in range(ROUND_SIZES[rnd]):
            m = empty_match(rnd, i)
            matches.append(m)
            by_id[m["id"]] = m
    if wiki:
        for wm in wiki["matches"]:
            m = by_id.get(wm["id"])
            if not m:
                continue
            m["p"] = [player_id(p) for p in wm["p"]]
            m["score"] = wm.get("score") or [None, None]
            m["sets"] = wm.get("sets")
            m["date"], m["time"], m["match_no"] = wm.get("date"), wm.get("time"), wm.get("match_no")
            for side in (0, 1):
                p = wm["p"][side]
                if p and p.get("avg") is not None:
                    m["stats"][side]["avg"] = p["avg"]
            m["_bold"] = [bool(p and p.get("bold")) for p in wm["p"]]
            m["source"] = "wikipedia"

    # ------------------------------------------------ Sportradar: stats on top
    sr_on = source_enabled(config, "sportradar")
    sr_days = sorted((DATA / "sportradar" / "daily").glob("*.json")) if sr_on else []
    sr_meta = read_json(DATA / "sportradar" / "meta.json", {}) if sr_on else {}
    sr_count = 0
    sr_last = None
    for f in sr_days:
        day = read_json(f, {})
        if day.get("fetched_at"):
            sr_last = max(sr_last or "", day["fetched_at"])
        for sm in day.get("matches", []):
            comps = sm.get("competitors", [])
            if len(comps) != 2:
                continue
            target, flip = find_match(matches, players, comps[0]["name"], comps[1]["name"], SR_ROUNDS.get(sm.get("round") or ""))
            if target is None:
                rnd = SR_ROUNDS.get(sm.get("round") or "")
                if not rnd:
                    continue
                target = place_sr_match(matches, by_id, players, rnd, comps, player_id)
                flip = False
                if target is None:
                    continue
            sr_count += 1
            sides = [comps[1], comps[0]] if flip else comps
            for side in (0, 1):
                if target["p"][side] is None:
                    target["p"][side] = player_id({"name": display_name(sides[side]["name"]),
                                                   "country": sides[side].get("country_code") or ""})
                st = {SR_STATS[k]: v for k, v in (sides[side].get("stats") or {}).items() if k in SR_STATS}
                target["stats"][side].update({k: v for k, v in st.items() if v is not None})
            hs, as_ = sm.get("home_score"), sm.get("away_score")
            if hs is not None and as_ is not None:
                sc = [as_, hs] if flip else [hs, as_]
                if sm.get("status") in ("closed", "ended", "live") or target["score"][0] is None:
                    target["score"] = sc
            if sm.get("periods"):
                target["sets"] = [list(reversed(p)) for p in sm["periods"]] if flip else sm["periods"]
            if sm.get("start_time"):
                t = dt.datetime.fromisoformat(sm["start_time"].replace("Z", "+00:00")).astimezone(UK)
                target["date"] = target["date"] or t.date().isoformat()
                target["time"] = target["time"] or t.strftime("%H:%M")
                target["planned"] = t.strftime("%Y-%m-%dT%H:%M")  # Sportradar's start time for this match
            target["sr_status"] = sm.get("status")
            if sm.get("winner_id"):
                target["sr_winner"] = 1 if (sm["winner_id"] == sides[1]["id"]) else 0
            target["source"] = "sportradar" if target.get("source") != "wikipedia" else "wikipedia+sportradar"
    sources["sportradar"] = {"enabled": sr_on, "active": sr_count > 0, "fetched_at": sr_last,
                             "matches": sr_count, "requests_last_30_days": (sr_meta or {}).get("requests_last_30_days")}

    # ------------------------------------------------ winners, propagation, status
    today = now_utc().astimezone(UK).date().isoformat()
    for ri, rnd in enumerate(ROUND_KEYS):
        need = first_to(config, rnd)
        for i in range(ROUND_SIZES[rnd]):
            m = by_id[f"{rnd}-{i + 1}"]
            if ri > 0:
                prev = ROUND_KEYS[ri - 1]
                for side in (0, 1):
                    feeder = by_id[f"{prev}-{2 * i + side + 1}"]
                    if m["p"][side] is None and feeder["winner"] is not None:
                        m["p"][side] = feeder["p"][feeder["winner"]]
            a, b = m["score"]
            winner = None
            if m.get("sr_winner") is not None and m.get("sr_status") in ("closed", "ended"):
                winner = m["sr_winner"]
            elif a == "w/o":
                winner = 0
            elif isinstance(a, int) and isinstance(b, int) and max(a, b) >= need and a != b:
                winner = 0 if a > b else 1
            elif m.get("_bold") and sum(m["_bold"]) == 1 and (a is not None or b is not None):
                winner = m["_bold"].index(True)
            m["winner"] = winner if m["p"][0] and m["p"][1] else None
            if m["winner"] is not None:
                m["status"] = "done"
            elif m.get("sr_status") == "live" or (isinstance(a, int) and isinstance(b, int) and (a or b)):
                m["status"] = "live"
            elif m["p"][0] and m["p"][1]:
                m["status"] = "scheduled"
            m.pop("_bold", None); m.pop("sr_winner", None)

    # ------------------------------------------------ tournament totals per player
    for p in players.values():
        p.update({"played": 0, "won": 0, "legs_for": 0, "legs_against": 0, "sets_for": 0, "sets_against": 0,
                  "eliminated_in": None, "status": "in"})
    for m in matches:
        if m["status"] != "done":
            continue
        for side in (0, 1):
            pid = m["p"][side]
            p = players[pid]
            p["played"] += 1
            if m["winner"] == side:
                p["won"] += 1
            else:
                p["eliminated_in"] = m["round"]
                p["status"] = "out"
            if isinstance(m["score"][side], int):
                p["sets_for"] += m["score"][side]
                p["sets_against"] += m["score"][1 - side] or 0
            for s in m["sets"] or []:
                if isinstance(s[side], int) and isinstance(s[1 - side], int):
                    p["legs_for"] += s[side]; p["legs_against"] += s[1 - side]
    final = by_id["F-1"]
    if final["status"] == "done":
        players[final["p"][final["winner"]]]["status"] = "champion"

    wiki_profiles = (read_json(DATA / "wiki" / "players.json", {}) or {}).get("players", {}) if wiki_on else {}
    profiles = {}
    for pid in players:
        prof = wiki_profiles.get(pid)
        if prof is None:
            # Ids can differ when spellings drift; fall back to a name match.
            for k, v in wiki_profiles.items():
                if names_match(k.replace("-", " "), players[pid]["name"]):
                    prof = v
                    break
        if prof:
            profiles[pid] = prof
            players[pid]["rank"] = profile_rank(prof)

    oom = apply_order_of_merit(config, players, (wiki or {}).get("prize_money") or config["tournament"].get("prize_money", {})) if wiki_on else None
    model = apply_model(config, players, matches)
    market = apply_market(config, players, matches) if source_enabled(config, "odds") else None

    played = [m for m in matches if m["status"] == "done"]
    current_round = next((r for r in ROUND_KEYS if any(m["status"] != "done" for m in matches if m["round"] == r)), "F")
    site = {
        "generated_at": iso(now_utc()),
        "today_uk": today,
        "tournament": config["tournament"],
        "sources": sources,
        "bracket_order_reliable": bool(wiki and wiki.get("bracket_order_reliable")),
        "current_round": current_round,
        "history": history_summary() if sr_on else [],
        "nine_darters": ((wiki or {}).get("nine_darters") or []) + config["tournament"].get("nine_darters", []),
        "prize_money": (wiki or {}).get("prize_money") or config["tournament"].get("prize_money", {}),
        "matches_played": len(played),
        "order_of_merit": oom,
        "model": model,
        "market": market,
        "odds": (model or {}).pop("odds", None),
        "players": players,
        "matches": [{k: v for k, v in m.items() if v not in (None, [], {}) or k in ("p", "winner", "score")}
                    for m in matches],
    }
    changed = write_json(DATA / "site.json", strip_volatile_compare(site), compact=True)
    write_json(DATA / "profiles.json", profiles, compact=True)
    print(f"build: {len(players)} players, {len(played)} matches finished, current round {current_round}"
          f"{' (site.json updated)' if changed else ''}")


BOOK_NAMES = {"pinnacle": "Pinnacle", "betfair-ex": "the Betfair exchange"}


def apply_market(config: dict, players: dict, matches: list[dict]) -> dict | None:
    """Bookmakers' view of each match, with the margin taken out.

    Uses a sharp book (Pinnacle, then the Betfair exchange) when it has a price, otherwise the
    median across the bookmakers fetched. Adds m["market"] = {"p": side 0's chance, "src", "at"}."""
    store = read_json(DATA / "odds" / "matches.json", {}) or {}
    fixtures = store.get("fixtures") or {}
    if not fixtures:
        return None
    sharp = config["sources"]["odds"].get("sharp", [])
    n = 0
    for m in matches:
        a, b = m["p"]
        if not a or not b:
            continue
        na, nb = players[a]["name"], players[b]["name"]
        for f in fixtures.values():
            fa, fb = f.get("p") or [None, None]
            if not fa or not fb:
                continue
            if not m.get("planned") and f.get("start") and m["status"] != "done" and (
                    (names_match(fa, na) and names_match(fb, nb)) or (names_match(fa, nb) and names_match(fb, na))):
                t = dt.datetime.fromisoformat(f["start"].replace("Z", "+00:00")).astimezone(UK)
                m["planned"] = t.strftime("%Y-%m-%dT%H:%M")  # the bookmakers' listed start
            if not f.get("books"):
                continue
            if names_match(fa, na) and names_match(fb, nb):
                flip = False
            elif names_match(fa, nb) and names_match(fb, na):
                flip = True
            else:
                continue
            fair = {}
            for book, (pa, pb) in f["books"].items():
                ia, ib = 1 / pa, 1 / pb
                fair[book] = ia / (ia + ib)
            src = next((bk for bk in sharp if bk in fair), None)
            if src:
                p, label = fair[src], BOOK_NAMES.get(src, src)
            else:
                vals = sorted(fair.values())
                mid = len(vals) // 2
                p = vals[mid] if len(vals) % 2 else (vals[mid - 1] + vals[mid]) / 2
                label = f"the median of {len(vals)} bookmakers"
            m["market"] = {"p": round(1 - p if flip else p, 3), "src": label, "at": f.get("fetched")}
            n += 1
            break
    print(f"build: bookmaker prices for {n} matches")
    return {"provider": store.get("provider", "OddsPapi"), "matches": n}


DROP_STAGE = {1: "R1", 3: "R2", 5: "R3", 7: "R4", 9: "QF", 10: "SF", 11: "F"}


def banked(p: dict, pm: dict) -> int:
    """Prize money a player is guaranteed at this tournament so far (as the site shows it)."""
    if not pm.get("R1"):
        return 0
    if p.get("status") == "champion":
        return pm.get("W", 0)
    if p.get("status") == "out":
        return pm.get(p.get("eliminated_in"), 0)
    return pm.get(ROUND_KEYS[min(p.get("won", 0), len(ROUND_KEYS) - 1)], 0)


def dropping_off(config: dict) -> dict:
    """What each player earned at the same event two years ago: it leaves the Order of Merit when this one ends."""
    cfg = config["tournament"].get("order_of_merit_drop") or {}
    hist = (read_json(DATA / "elo" / "history.json", {}) or {}).get("articles", {})
    ev = hist.get(cfg.get("article", ""))
    if not ev or not cfg.get("prize"):
        return {}
    best: dict = {}
    for m in ev.get("matches", []):
        key = DROP_STAGE.get(m.get("stage"))
        if not key:
            continue
        for side in (0, 1):
            k = m["k"][side]
            won_final = key == "F" and m["score"][side] > m["score"][1 - side]
            stage = "W" if won_final else key
            order = ROUND_KEYS + ["W"]
            if k not in best or order.index(stage) > order.index(best[k]):
                best[k] = stage
    return {k: cfg["prize"].get(st, 0) for k, st in best.items()}


def apply_order_of_merit(config: dict, players: dict, prize_money: dict) -> dict | None:
    """Order of Merit rank and prize money (rolling two years), from Wikipedia's copy, plus a projection:
    the money banked here added, and the same event two years ago taken off, as the PDC does when it ends."""
    oom = read_json(DATA / "wiki" / "order_of_merit.json", {}) or {}
    rows = []
    for r in oom.get("rankings") or []:
        if rows and r["rank"] < rows[-1]["rank"]:
            break  # a second (older) table follows the current one
        rows.append(r)
    if not rows:
        return None
    drop = dropping_off(config)
    proj = {name_key(r["name"]): {"name": r["name"], "money": r["money"] - drop.get(name_key(r["name"]), 0)} for r in rows}
    n = 0
    pid_key = {}
    for pid, p in players.items():
        r = next((x for x in rows if name_key(x["name"]) == name_key(p["name"])), None) or \
            next((x for x in rows if names_match(x["name"], p["name"])), None)
        k = name_key(r["name"]) if r else name_key(p["name"])
        pid_key[pid] = k
        if r:
            p["oom_rank"], p["oom_money"] = r["rank"], r["money"]
            p["rank"] = r["rank"]  # more current than the infobox
            n += 1
        cur = proj.setdefault(k, {"name": p["name"], "money": -drop.get(k, 0)})
        cur["money"] += banked(p, prize_money)
        p["oom_drop"] = drop.get(k, 0)
    ordered = sorted(proj.values(), key=lambda x: -x["money"])
    rank, prev = 0, None
    for i, x in enumerate(ordered):
        if x["money"] != prev:
            rank, prev = i + 1, x["money"]
        x["rank"] = rank
    for pid, p in players.items():
        x = proj[pid_key[pid]]
        if x["money"] > 0:
            p["oom_proj_money"], p["oom_proj_rank"] = x["money"], x["rank"]
    print(f"build: Order of Merit for {n} players (updated {oom.get('updated')}); {len(drop)} players have money dropping off")
    return {"updated": oom.get("updated"), "source_url": oom.get("source_url"), "players": n,
            "drop_event": (config["tournament"].get("order_of_merit_drop") or {}).get("label") if drop else None}


STAGE_SHORT = {0: "Prelim", 1: "R1", 3: "R2", 5: "R3", 7: "R4", 9: "QF", 10: "SF", 11: "F"}


def apply_wc_history(events: list[dict], key_of: dict, players: dict):
    """Each player's record at past World Championships in the model's results (2018 on), for the
    storylines: p["wc"] = {"years": [...], "wins": n, "best": "SF", "best_avg": 101.2, "from": 2018}."""
    wcs = [ev for ev in events if ev.get("event") == "WC"]
    if not wcs:
        return
    first = min(ev["year"] for ev in wcs)
    rec: dict = {}
    for ev in wcs:
        for m in ev["matches"]:
            st = m.get("stage")
            for side in (0, 1):
                r = rec.setdefault(m["k"][side], {"years": set(), "wins": 0, "best": -1, "best_avg": None})
                r["years"].add(ev["year"])
                won = m["score"][side] > m["score"][1 - side]
                r["wins"] += won
                reach = (12 if won and st == 11 else st) if st is not None else -1
                r["best"] = max(r["best"], reach)
                a = (m.get("avg") or [None, None])[side]
                if a and (r["best_avg"] is None or a > r["best_avg"]):
                    r["best_avg"] = a
    for pid, k in key_of.items():
        r = rec.get(k)
        p = players[pid]
        if not r:
            p["wc"] = {"years": [], "wins": 0, "from": first}
            continue
        p["wc"] = {"years": sorted(r["years"]), "wins": r["wins"], "from": first,
                   "best": "W" if r["best"] == 12 else STAGE_SHORT.get(r["best"]), "best_avg": r["best_avg"]}


def write_h2h(events: list[dict], key_of: dict):
    """All-time meetings between this year's players, from the past results the model uses.

    data/h2h.json: {"pairs": {"pid_a|pid_b" (sorted): {"w": [wins a, wins b], "m": [latest meetings]}}}.
    The site loads it only on the head-to-head page."""
    pid_of = {k: pid for pid, k in key_of.items()}
    pairs: dict = {}
    for ev in events:
        for m in ev["matches"]:
            a, b = pid_of.get(m["k"][0]), pid_of.get(m["k"][1])
            if not a or not b or a == b:
                continue
            sa, sb = m["score"]
            if (a, b) != tuple(sorted((a, b))):
                a, b, sa, sb = b, a, sb, sa
            rec = pairs.setdefault(f"{a}|{b}", {"w": [0, 0], "m": []})
            rec["w"][0 if sa > sb else 1] += 1
            stage = re.split(r"[,(]", m.get("label") or "")[0].strip()
            rec["m"].append([ev["title"], stage, sa, sb, m["unit"]])
    for rec in pairs.values():
        rec["m"] = rec["m"][-8:][::-1]  # newest first
    first = events[0]["year"] if events else None
    write_json(DATA / "h2h.json", {"from": first, "events": len(events), "pairs": pairs}, compact=True)


def apply_model(config: dict, players: dict, matches: list[dict]) -> dict | None:
    """Elo ratings from past PDC events plus this tournament's results and form.

    Adds to each player: elo (from results), rating (elo + form, used for predictions).
    Adds to each finished match: p_pre (side 0's chance before it started); to each match still to
    finish with both players known: p_now. Returns the model summary and the title odds."""
    mcfg = config.get("model", {})
    if not mcfg.get("enabled", True):
        return None
    events = elo_mod.history_events()
    if not events:
        print("build: no past results for the Elo model yet (run fetch_history_wiki.py)")
        return None
    params = elo_mod.Params.from_dict(mcfg.get("elo"))
    elo = elo_mod.run_history(params, events)
    key_of = {}
    for pid, p in players.items():
        k = name_key(p["name"])
        if k not in elo.rating:
            k = next((hk for hk, nm in elo.names.items() if names_match(nm, p["name"])), k)
        key_of[pid] = k
    write_h2h(events, key_of)
    apply_wc_history(events, key_of, players)
    form = elo_mod.Form(params)
    ft = {r: first_to(config, r) for r in ROUND_KEYS}
    done = sorted((m for m in matches if m["status"] == "done"),
                  key=lambda m: (m.get("date") or "9", m.get("time") or "", m.get("match_no") or 0,
                                 ROUND_KEYS.index(m["round"]), m["index"]))
    for m in done:
        ka, kb = key_of[m["p"][0]], key_of[m["p"][1]]
        ra, rb = elo.strength(ka) + form.bonus(ka), elo.strength(kb) + form.bonus(kb)
        m["p_pre"] = round(elo.match_prob(ra, rb, "sets", ft[m["round"]]), 3)
        sa, sb = m["score"]
        if isinstance(sa, int) and isinstance(sb, int):
            elo.update(ka, kb, sa, sb, "sets", ra, rb)
        for side, k in ((0, ka), (1, kb)):
            a = (m.get("stats") or [{}, {}])[side].get("avg")
            form.add(k, a)
            elo.observe_avg(k, a)
    rating = {}
    known = 0
    for pid, p in players.items():
        k = key_of[pid]
        known += k in elo.played
        p["elo"] = round(elo.strength(k))  # results and scoring combined, before form
        p["scoring"] = round(elo.scoring(k), 2)
        rating[pid] = elo.strength(k) + form.bonus(k)
        p["rating"] = round(rating[pid], 1)

    def prob(a, b, rnd):
        return elo.match_prob(rating[a], rating[b], "sets", ft[rnd])

    for m in matches:
        if m["status"] != "done" and m["p"][0] and m["p"][1]:
            m["p_now"] = round(prob(m["p"][0], m["p"][1], m["round"]), 3)
    order = [m["id"] for r in ROUND_KEYS for m in sorted((x for x in matches if x["round"] == r), key=lambda x: x["index"])]
    sim_matches = {m["id"]: {"round": m["round"], "index": m["index"], "p": m["p"],
                             "winner": m["winner"] if m["status"] == "done" else None} for m in matches}
    runs = int(mcfg.get("sim_runs", 10000))
    reach = elo_mod.simulate(order, sim_matches, rating, prob, runs=runs)
    odds = {pid: {k: v for k, v in d.items() if k != "R1"} for pid, d in reach.items()}
    bt = read_json(DATA / "elo" / "backtest.json", {}) or {}
    n_hist = sum(len(e["matches"]) for e in events)
    print(f"build: Elo from {n_hist} past matches in {len(events)} events; {known}/{len(players)} players have history; "
          f"{runs} simulations")
    return {"kind": "elo", "S": params.S, "upset_floor": params.upset_floor, "sets_damp": params.sets_damp, "sim_runs": runs,
            "history_matches": n_hist, "history_events": len(events),
            "history_from": events[0]["year"], "history_to": events[-1]["year"],
            "players_with_history": known, "backtest": bt.get("tests"),
            "backtest_all": bt.get("all_events_after_tuning"), "odds": odds}


def profile_rank(prof: dict):
    """Current PDC ranking, or the latest season-end ranking from the performance timeline."""
    if isinstance(prof.get("current_rank"), int):
        return prof["current_rank"]
    tl = prof.get("timeline") or {}
    for row in tl.get("rows", []):
        if "ranking" in row["event"].lower():
            for v in reversed(row["results"]):
                if str(v).strip().isdigit():
                    return int(v)
    return None


def history_summary() -> list[dict]:
    """Totals and records for past editions (from Sportradar), for the records page."""
    hist = read_json(DATA / "sportradar" / "history.json", {}) or {}
    out = []
    for sid, ed in hist.get("editions", {}).items():
        ms = [m for m in ed.get("matches", []) if m.get("status") in ("closed", "ended")]
        if not ms:
            continue
        ms.sort(key=lambda m: m.get("start_time") or "")
        running, total, avgs = [], 0, []
        best_avg = best_180 = best_co = None
        for m in ms:
            c = m.get("competitors", [])
            n = 0
            for i, comp in enumerate(c):
                st = comp.get("stats") or {}
                n += st.get("scores_180s") or 0
                opp = display_name(c[1 - i]["name"]) if len(c) == 2 else ""
                who = display_name(comp["name"])
                rnd = SR_ROUNDS.get(m.get("round") or "", "")
                if st.get("average_3_darts"):
                    avgs.append(st["average_3_darts"])
                    if not best_avg or st["average_3_darts"] > best_avg["value"]:
                        best_avg = {"value": st["average_3_darts"], "player": who, "opponent": opp, "round": rnd}
                if st.get("highest_checkout") and (not best_co or st["highest_checkout"] > best_co["value"]):
                    best_co = {"value": st["highest_checkout"], "player": who, "opponent": opp, "round": rnd}
                if st.get("scores_180s") is not None and (not best_180 or st["scores_180s"] > best_180["value"]):
                    best_180 = {"value": st["scores_180s"], "player": who, "opponent": opp, "round": rnd}
            total += n
            running.append(total)
        out.append({"name": ed.get("name"), "year": ed.get("year"), "matches": len(ms), "total_180": total,
                    "avg": round(sum(avgs) / len(avgs), 2) if avgs else None, "best_avg": best_avg,
                    "best_180": best_180, "best_co": best_co, "running_180": running})
    out.sort(key=lambda e: e.get("year") or "")
    return out


def strip_volatile_compare(site: dict) -> dict:
    """Keep generated_at stable when nothing else changed, so runs without news make no commit."""
    old = read_json(DATA / "site.json")
    if old:
        a = {k: v for k, v in old.items() if k not in ("generated_at", "today_uk")}
        b = {k: v for k, v in site.items() if k not in ("generated_at", "today_uk")}
        if a == b and old.get("today_uk") == site["today_uk"]:
            return old
    return site


def display_name(sr_name: str) -> str:
    if "," in sr_name:
        last, _, first = sr_name.partition(",")
        return f"{first.strip()} {last.strip()}"
    return sr_name


def find_match(matches, players, n1, n2, rnd):
    for m in matches:
        if rnd and m["round"] != rnd:
            continue
        if not (m["p"][0] and m["p"][1]):
            continue
        a, b = players[m["p"][0]]["name"], players[m["p"][1]]["name"]
        if names_match(a, n1) and names_match(b, n2):
            return m, False
        if names_match(a, n2) and names_match(b, n1):
            return m, True
    return None, False


def place_sr_match(matches, by_id, players, rnd, comps, player_id):
    """Without a Wikipedia draw: R1 matches fill the first free slot; later rounds go where a player's last win leads."""
    ri = ROUND_KEYS.index(rnd)
    if ri == 0:
        for i in range(ROUND_SIZES[rnd]):
            m = by_id[f"R1-{i + 1}"]
            if m["p"] == [None, None]:
                return m
        return None
    names = [display_name(c["name"]) for c in comps]
    prev = ROUND_KEYS[ri - 1]
    for i in range(ROUND_SIZES[rnd]):
        m = by_id[f"{rnd}-{i + 1}"]
        feeders = [by_id[f"{prev}-{2 * i + 1}"], by_id[f"{prev}-{2 * i + 2}"]]
        fnames = [[players[x]["name"] for x in f["p"] if x] for f in feeders]
        if any(names_match(names[0], x) for x in fnames[0]) or any(names_match(names[1], x) for x in fnames[1]):
            return m if m["p"] == [None, None] else None
    for i in range(ROUND_SIZES[rnd]):
        m = by_id[f"{rnd}-{i + 1}"]
        if m["p"] == [None, None]:
            return m
    return None


if __name__ == "__main__":
    build()
