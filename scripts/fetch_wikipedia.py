"""Fetch the draw, results and player profiles from English Wikipedia.

Writes:
  data/wiki/tournament.json  the draw (bracket order), results, averages, order of play
  data/wiki/players.json     one profile per player from their article's infobox and performance timeline
  data/wiki/raw/*.wiki       the article's wikitext, kept so parsing problems can be debugged

Wikipedia text is CC BY-SA 4.0; the site credits it on every page.
"""
from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
import time

import requests

from common import (DATA, ROUND_KEYS, ROUND_SIZES, USER_AGENT, iso, load_config, name_key, names_match,
                    now_utc, read_json, slugify, source_enabled, write_json)
import wikitext as wt

API = "https://en.wikipedia.org/w/api.php"
OUT = DATA / "wiki"
SESSION = requests.Session()
SESSION.headers["User-Agent"] = USER_AGENT


def api(params: dict) -> dict:
    params = {"format": "json", "formatversion": "2", "maxlag": "5", **params}
    for attempt in range(4):
        try:
            r = SESSION.get(API, params=params, timeout=30)
            if r.status_code == 200:
                data = r.json()
                if data.get("error", {}).get("code") == "maxlag":
                    time.sleep(5 * (attempt + 1)); continue
                return data
        except requests.RequestException as e:
            print(f"  wikipedia request failed: {e}", file=sys.stderr)
        time.sleep(2 * (attempt + 1))
    raise RuntimeError("Wikipedia API did not answer")


def get_pages(titles: list[str]) -> dict[str, dict]:
    """Wikitext, revision id and thumbnail for up to 50 titles per request. Keyed by the title asked for."""
    result = {}
    for k in range(0, len(titles), 50):
        chunk = titles[k:k + 50]
        data = api({"action": "query", "prop": "revisions|pageimages", "rvprop": "content|ids",
                    "rvslots": "main", "redirects": "1", "titles": "|".join(chunk),
                    "piprop": "thumbnail|name", "pithumbsize": "320", "pilimit": "50"})
        q = data.get("query", {})
        alias = {}
        for n in q.get("normalized", []):
            alias[n["to"]] = n["from"]
        for rd in q.get("redirects", []):
            alias[rd["to"]] = alias.get(rd["from"], rd["from"])
        for page in q.get("pages", []):
            if page.get("missing") or not page.get("revisions"):
                continue
            rev = page["revisions"][0]
            asked = alias.get(page["title"], page["title"])
            result[asked] = {
                "title": page["title"],
                "revid": rev.get("revid"),
                "text": rev["slots"]["main"]["content"],
                "thumbnail": (page.get("thumbnail") or {}).get("source"),
                "image": page.get("pageimage"),
            }
        time.sleep(0.5)
    return result


# ---------------------------------------------------------------- players in cells

DEC_RE = re.compile(r"(?<![\d.])(\d{2,3}\.\d{1,2})(?![\d.])")
SCORE_RE = re.compile(r"^\s*(\d{1,2})\s*[–\-—:]\s*(\d{1,2})\s*$")
WO_RE = re.compile(r"\bw/?o\b|walkover|withdr", re.I)
SEED_RE = re.compile(r"\((\d{1,2})\)")
COUNTRY_CODE_RE = re.compile(r"^[A-Z]{3}$")


def parse_player(raw: str) -> dict | None:
    """Name, wiki title, country code, seed and average from one bracket or table cell."""
    if not raw or not raw.strip():
        return None
    text = wt.clean(raw)
    country = ""
    for t in wt.templates(text, top_level_only=False):
        if wt.FLAG_TEMPLATES.match(t.name.lower()):
            for v in t.params.values():
                v = wt.plain(v) if "[[" in v else v.strip()
                if COUNTRY_CODE_RE.match(v):
                    country = v
                    break
                if not country and v and len(v) < 25 and "[[" not in v and v[0].isupper():
                    country = v
            if country:
                break
    lks = [(t, l) for t, l in wt.links(text) if not re.match(r"^\d{4}", t) and "darts championship" not in t.lower()]
    plain = wt.plain(text)
    avg = None
    m = DEC_RE.search(plain)
    if m:
        avg = float(m.group(1))
    seed = None
    sm = SEED_RE.search(plain)
    if sm:
        seed = int(sm.group(1))
    if lks:
        title, label = lks[0]
        name = wt.plain(label) or title
    else:
        title = ""
        name = DEC_RE.sub("", plain)
        name = SEED_RE.sub("", name)
        name = re.sub(r"[\(\)\[\]*†‡#]", "", name).strip()
    name = re.sub(r"\s+", " ", name).strip()
    if not name or name.lower() in ("bye", "tbd", "tba", "winner", "qualifier") or not re.search(r"[A-Za-z]", name):
        return None
    if re.fullmatch(r"(?i)(winner|loser) .*|.*qualifier.*", name):
        return None
    return {"name": name, "wiki": title, "country": country, "seed": seed, "avg": avg,
            "bold": "'''" in raw}


# ---------------------------------------------------------------- bracket templates

BRACKET_PARAM = re.compile(r"^RD(\d+)-(team|seed|score)(\d+)(?:-(\d+))?$", re.I)


def bracket_blocks(text: str) -> list[dict]:
    """Every template that carries RDn-teamNN params, as {rounds: {n: [slot dicts]}}."""
    blocks = []
    for t in wt.templates(wt.clean(text), top_level_only=False):
        rounds: dict[int, dict[int, dict]] = {}
        for k, v in t.params.items():
            m = BRACKET_PARAM.match(k.strip())
            if not m:
                continue
            rd, kind, idx, sub = int(m.group(1)), m.group(2).lower(), int(m.group(3)), m.group(4)
            slot = rounds.setdefault(rd, {}).setdefault(idx, {})
            if kind == "score" and sub:
                slot.setdefault("set_scores", {})[int(sub)] = wt.plain(v)
            else:
                slot[kind] = v
        if rounds:
            label = wt.plain(t.params.get("RD1", "")).lower()
            blocks.append({"name": t.name, "start": t.start, "rounds": rounds,
                           "first_round": round_from_label(label)})
    blocks.sort(key=lambda b: b["start"])
    # Nested search can find the same template twice; drop exact duplicates.
    seen, unique = set(), []
    for b in blocks:
        if b["start"] in seen:
            continue
        seen.add(b["start"]); unique.append(b)
    return unique


def round_from_label(label: str) -> str | None:
    """Bracket templates name each column, e.g. RD1=First round (best of 5 sets)."""
    for word, key in (("quarter", "QF"), ("semi", "SF"), ("first", "R1"), ("second", "R2"), ("third", "R3"),
                      ("fourth", "R4"), ("last 128", "R1"), ("last 64", "R2"), ("last 32", "R3"),
                      ("last 16", "R4"), ("final", "F")):
        if word in label:
            return key
    return None


def score_value(raw: str):
    p = wt.plain(raw or "")
    if WO_RE.search(p):
        return "w/o"
    m = re.search(r"\d{1,2}", p)
    return int(m.group(0)) if m else None


def bracket_from_blocks(blocks: list[dict]) -> dict[str, list[dict]] | None:
    """Assemble the 128-player draw. Section blocks come first in the article (their RD1 adds up
    to 128 players); the block after them, if any, carries the later rounds."""
    rounds: dict[str, list] = {k: [None] * ROUND_SIZES[k] for k in ROUND_KEYS}
    offset_players = 0
    later = []
    for b in blocks:
        rd1 = b["rounds"].get(1, {})
        n_teams = max(rd1.keys(), default=0)
        is_section = b["first_round"] in (None, "R1")
        if is_section and offset_players < 128 and n_teams in (2, 4, 8, 16, 32, 64, 128):
            base = offset_players
            for rd, slots in sorted(b["rounds"].items()):
                key_idx = rd - 1
                if key_idx >= len(ROUND_KEYS):
                    continue
                key = ROUND_KEYS[key_idx]
                per_match_base = base >> key_idx  # slot offset in this round
                for idx, slot in slots.items():
                    pos = per_match_base + (idx - 1)
                    _place(rounds, key, pos, slot)
            offset_players += n_teams
        else:
            later.append(b)
    if offset_players < 128 and not later:
        if offset_players == 0:
            return None
    for b in later:
        rd1 = b["rounds"].get(1, {})
        n_teams = max(rd1.keys(), default=0)
        if n_teams < 2:
            continue
        if b["first_round"] and b["first_round"] != "R1":
            first_round = ROUND_KEYS.index(b["first_round"])
        else:
            first_round = ROUND_KEYS.index("F") - (n_teams.bit_length() - 2)
        if first_round < 0:
            continue
        for rd, slots in b["rounds"].items():
            ki = first_round + rd - 1
            if ki >= len(ROUND_KEYS):
                continue
            for idx, slot in slots.items():
                _place(rounds, ROUND_KEYS[ki], idx - 1, slot)
    return rounds


def _place(rounds, key, slot_pos, slot):
    match_i, side = divmod(slot_pos, 2)
    if match_i >= len(rounds[key]):
        return
    m = rounds[key][match_i] or {"p": [None, None], "score": [None, None], "sets": None}
    rounds[key][match_i] = m
    player = parse_player(slot.get("team", ""))
    if player:
        seed_raw = wt.plain(slot.get("seed", ""))
        if seed_raw.isdigit():
            player["seed"] = int(seed_raw)
        m["p"][side] = player
    m["score"][side] = score_value(slot.get("score", ""))


# ---------------------------------------------------------------- results tables

MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                        "september", "october", "november", "december"], 1)}
DATE_RE = re.compile(r"(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)", re.I)
DATE_RE2 = re.compile(r"(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})", re.I)
TIME_RE = re.compile(r"\b(\d{1,2}):(\d{2})\b")


def round_from_text(s: str) -> str | None:
    s = wt.plain(s).strip().lower()
    if not s:
        return None
    if re.fullmatch(r"(r|round\s*)?1|first round|round of 128|last 128", s):
        return "R1"
    if re.fullmatch(r"(r|round\s*)?2|second round|round of 64|last 64", s):
        return "R2"
    if re.fullmatch(r"(r|round\s*)?3|third round|round of 32|last 32", s):
        return "R3"
    if re.fullmatch(r"(r|round\s*)?4|fourth round|round of 16|last 16", s):
        return "R4"
    if s in ("qf", "quarter-final", "quarter-finals", "quarterfinal", "quarter final", "quarter-final(s)"):
        return "QF"
    if s in ("sf", "semi-final", "semi-finals", "semifinal", "semi final"):
        return "SF"
    if s in ("f", "final"):
        return "F"
    return None


def date_from_context(ctx: list[str], start_year: int, start_month: int) -> tuple[str | None, str | None]:
    day = when = None
    for line in reversed(ctx):
        if day is None:
            m = DATE_RE.search(line)
            if m:
                d, mon = int(m.group(1)), MONTHS[m.group(2).lower()]
            else:
                m2 = DATE_RE2.search(line)
                d, mon = (int(m2.group(2)), MONTHS[m2.group(1).lower()]) if m2 else (None, None)
            if d:
                year = start_year if mon >= start_month else start_year + 1
                day = f"{year}-{mon:02d}-{d:02d}"
                tm = TIME_RE.search(line)
                if tm and when is None:
                    when = f"{int(tm.group(1)):02d}:{tm.group(2)}"
        if when is None:
            tm = TIME_RE.search(line)
            if tm:
                when = f"{int(tm.group(1)):02d}:{tm.group(2)}"
        if day and when:
            break
    return day, when


def results_from_tables(text: str, start_date: str) -> list[dict]:
    """Matches from the order-of-play / results tables (header has 'Player 1' and 'Score')."""
    sy, sm = int(start_date[:4]), int(start_date[5:7])
    out = []
    for tb in wt.tables(text):
        if not tb.rows:
            continue
        header_rows = [r for r in tb.rows if r and all(c.header for c in r)]
        header_txt = " ".join(wt.plain(c.raw).lower() for r in header_rows for c in r)
        if not ("player" in header_txt and ("score" in header_txt or "result" in header_txt)):
            continue
        if "opponent" in header_txt or "average" in header_txt and "player 2" not in header_txt:
            continue
        day, when = date_from_context(tb.context, sy, sm)
        # Column of "Round" and "Match" in the header if present.
        hdr = [wt.plain(c.raw).lower() for c in header_rows[-1]] if header_rows else []
        round_col = next((i for i, h in enumerate(hdr) if h.startswith("round")), None)
        match_col = next((i for i, h in enumerate(hdr) if "match" in h or h in ("no.", "#")), None)
        time_col = next((i for i, h in enumerate(hdr) if h in ("time", "start")), None)
        for row in tb.rows:
            if not row or all(c.header for c in row):
                continue
            cells = [c.raw for c in row]
            # Data rows can also hold a date heading spanning all columns.
            if len(set(id(c) for c in row)) == 1:
                d2, t2 = date_from_context([wt.plain(cells[0])], sy, sm)
                if d2:
                    day, when = d2, t2 or when
                continue
            player_idx = []
            for i, c in enumerate(cells):
                if i == round_col or i == match_col:
                    continue
                p = parse_player(c)
                if p and not SCORE_RE.match(wt.plain(c)) and (p["wiki"] or len(p["name"].split()) >= 2):
                    player_idx.append((i, p))
            if len(player_idx) < 2:
                continue
            (i1, p1), (i2, p2) = player_idx[0], player_idx[1]
            score, sets, s_idx = [None, None], [], None
            for i in range(i1 + 1, i2):
                m = SCORE_RE.match(wt.plain(cells[i]))
                if m:
                    score, s_idx = [int(m.group(1)), int(m.group(2))], i
                    break
                if WO_RE.search(wt.plain(cells[i])):
                    score, s_idx = ["w/o", None], i
            # Averages: in the player cell, or a separate cell next to it.
            if p1["avg"] is None:
                for i in range(i1 + 1, s_idx if s_idx is not None else i2):
                    m = DEC_RE.search(wt.plain(cells[i]))
                    if m:
                        p1["avg"] = float(m.group(1)); break
            if p2["avg"] is None:
                for i in list(range(s_idx + 1 if s_idx is not None else i1 + 1, i2)) + [i2 + 1]:
                    if i < len(cells):
                        m = DEC_RE.search(wt.plain(cells[i]))
                        if m:
                            p2["avg"] = float(m.group(1)); break
            for i in range(i2 + 1, len(cells)):
                m = SCORE_RE.match(wt.plain(cells[i]))
                if m:
                    sets.append([int(m.group(1)), int(m.group(2))])
            rnd = round_from_text(cells[round_col]) if round_col is not None and round_col < len(cells) else None
            if rnd is None:
                for c in cells[:i1]:
                    rnd = round_from_text(c)
                    if rnd:
                        break
            mno = None
            if match_col is not None and match_col < len(cells):
                mm = re.search(r"\d+", wt.plain(cells[match_col]))
                mno = int(mm.group(0)) if mm else None
            t_cell = None
            if time_col is not None and time_col < len(cells):
                tm = TIME_RE.search(wt.plain(cells[time_col]))
                t_cell = f"{int(tm.group(1)):02d}:{tm.group(2)}" if tm else None
            # Bold marks the winner when no score is given (walkovers).
            out.append({"round": rnd, "match_no": mno, "date": day, "time": t_cell or when,
                        "p": [p1, p2], "score": score, "sets": sets or None})
    return out


# ---------------------------------------------------------------- assemble

def build_tournament(text: str, config: dict) -> dict:
    start_date = config["tournament"]["start_date"]
    blocks = bracket_blocks(text)
    rounds = bracket_from_blocks(blocks) if blocks else None
    table_matches = results_from_tables(text, start_date)
    notes = []
    if rounds is None:
        notes.append("No bracket templates found; draw order comes from the results tables.")
        rounds = {k: [None] * ROUND_SIZES[k] for k in ROUND_KEYS}
        r1 = [m for m in table_matches if m["round"] == "R1"]
        r1.sort(key=lambda m: (m["match_no"] is None, m["match_no"] or 0))
        for i, m in enumerate(r1[:64]):
            rounds["R1"][i] = {"p": [m["p"][0], m["p"][1]], "score": [None, None], "sets": None}
    bracket_order_reliable = bool(blocks)

    # Attach the results tables (averages, sets, dates) to the bracket by player pair.
    used = set()
    for key in ROUND_KEYS:
        for i, m in enumerate(rounds[key]):
            if not m or not m["p"][0] or not m["p"][1]:
                continue
            for j, tmatch in enumerate(table_matches):
                if j in used:
                    continue
                if tmatch["round"] and tmatch["round"] != key:
                    continue
                a, b = tmatch["p"]
                if names_match(a["name"], m["p"][0]["name"]) and names_match(b["name"], m["p"][1]["name"]):
                    flip = False
                elif names_match(a["name"], m["p"][1]["name"]) and names_match(b["name"], m["p"][0]["name"]):
                    flip = True
                else:
                    continue
                used.add(j)
                _merge_table(m, tmatch, flip)
                break
    # Table matches that are not in the bracket yet (later rounds before the article's bracket is updated).
    extra = [t for j, t in enumerate(table_matches) if j not in used]

    matches = []
    for key in ROUND_KEYS:
        for i, m in enumerate(rounds[key]):
            m = m or {"p": [None, None], "score": [None, None], "sets": None}
            matches.append({"id": f"{key}-{i + 1}", "round": key, "index": i, **m})
    for t in extra:
        if t["round"]:
            _place_extra(matches, t)
    return {"matches": matches, "bracket_order_reliable": bracket_order_reliable, "notes": notes,
            "bracket_blocks": len(blocks), "table_matches": len(table_matches)}


def _merge_table(m: dict, t: dict, flip: bool):
    tp = list(reversed(t["p"])) if flip else t["p"]
    ts = list(reversed(t["score"])) if flip and t["score"][1] is not None else t["score"]
    for side in (0, 1):
        if tp[side].get("avg") is not None:
            m["p"][side]["avg"] = tp[side]["avg"]
        if not m["p"][side].get("country") and tp[side].get("country"):
            m["p"][side]["country"] = tp[side]["country"]
        if not m["p"][side].get("wiki") and tp[side].get("wiki"):
            m["p"][side]["wiki"] = tp[side]["wiki"]
    if ts[0] is not None and (m["score"][0] is None or m["score"][1] is None):
        m["score"] = ts
    if t["sets"]:
        m["sets"] = [list(reversed(s)) for s in t["sets"]] if flip else t["sets"]
    for k in ("date", "time", "match_no"):
        if t.get(k):
            m[k] = t[k]


def _place_extra(matches: list[dict], t: dict):
    """A later-round match from the tables: put it where its players' previous matches lead."""
    by_id = {m["id"]: m for m in matches}
    ri = ROUND_KEYS.index(t["round"])
    if ri == 0:
        return
    prev = ROUND_KEYS[ri - 1]
    for i in range(ROUND_SIZES[t["round"]]):
        target = by_id[f"{t['round']}-{i + 1}"]
        feeders = [by_id[f"{prev}-{2 * i + 1}"], by_id[f"{prev}-{2 * i + 2}"]]
        names = [[p["name"] for p in f["p"] if p] for f in feeders]
        a, b = t["p"]
        in0 = lambda n, k: any(names_match(n, x) for x in names[k])
        if in0(a["name"], 0) and in0(b["name"], 1):
            sides = (a, b, False)
        elif in0(b["name"], 0) and in0(a["name"], 1):
            sides = (b, a, True)
        else:
            continue
        p0, p1, flip = sides
        if target["p"][0] is None and target["p"][1] is None:
            target["p"] = [dict(p0), dict(p1)]
        _merge_table(target, t, flip)
        return


# ---------------------------------------------------------------- player articles

INFOBOX_KEYS = {
    "nickname": ("nickname",),
    "birth_date": ("birth_date", "birthdate", "dob"),
    "birth_place": ("birth_place", "birthplace"),
    "hometown": ("hometown", "home_town"),
    "darts": ("darts",),
    "throws": ("laterality", "throws", "hand", "handedness"),
    "walk_on": ("music", "walk-on", "walk_on", "walkon", "walk-on music", "walk_on_music"),
    "organisation": ("organisation", "organization", "league"),
    "current_rank": ("currentrank", "current_rank", "ranking", "rank"),
}


def parse_infobox(text: str) -> dict:
    for t in wt.templates(wt.clean(text)):
        if t.name.lower().startswith("infobox") and "dart" in t.name.lower():
            out = {}
            for field, keys in INFOBOX_KEYS.items():
                for k in keys:
                    if t.params.get(k, "").strip():
                        val = wt.plain(t.params[k])
                        if val:
                            out[field] = val
                            break
            bd = t.get("birth_date", "birthdate")
            m = re.search(r"(\d{4})\|(\d{1,2})\|(\d{1,2})", bd)
            if m:
                out["birth_date"] = f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
            if "current_rank" in out:
                rm = re.search(r"\d+", out["current_rank"])
                out["current_rank"] = int(rm.group(0)) if rm else out["current_rank"]
            # Tournament wins are given as e.g. "wins = 12" or "pdc_titles".
            for k, v in t.params.items():
                lk = k.lower()
                if ("world" in lk or "wc" in lk) and ("best" in lk or "result" in lk) and v.strip():
                    out.setdefault("wc_best", wt.plain(v))
            return out
    return {}


YEAR_RE = re.compile(r"^(?:19|20)\d{2}(?:[/–-]\d{2,4})?$")


def parse_timeline(text: str) -> dict | None:
    """The 'Performance timeline' table: tournament rows by year columns."""
    sec = wt.section(text, r"performance timeline")
    if not sec:
        return None
    for tb in wt.tables(sec):
        years_row, years_idx = None, []
        for row in tb.rows:
            labels = [wt.plain(c.raw) for c in row]
            idx = [i for i, l in enumerate(labels) if YEAR_RE.match(l)]
            if len(idx) >= 2:
                years_row, years_idx = labels, idx
                break
        if not years_row:
            continue
        years = [years_row[i] for i in years_idx]
        rows = []
        for row in tb.rows:
            labels = [wt.plain(c.raw) for c in row]
            if labels == years_row or not labels:
                continue
            event = labels[0]
            if not event or YEAR_RE.match(event) or len(labels) < len(years_row) - 1:
                continue
            res = []
            for i in years_idx:
                v = labels[i] if i < len(labels) else ""
                res.append(v if v not in ("-", "—") else "")
            if any(res):
                rows.append({"event": event, "results": res})
        if rows:
            return {"years": years, "rows": rows}
    return None


def player_profiles(players: dict[str, dict], previous: dict) -> dict:
    """players: id -> {name, wiki}. Returns id -> profile."""
    titles = sorted({p["wiki"] for p in players.values() if p.get("wiki")})
    pages = get_pages(titles) if titles else {}
    out = {}
    for pid, p in players.items():
        page = pages.get(p.get("wiki", ""))
        if not page:
            if pid in previous:
                out[pid] = previous[pid]
            continue
        prof = {"wiki_title": page["title"], "revid": page["revid"], **parse_infobox(page["text"])}
        tl = parse_timeline(page["text"])
        if tl:
            prof["timeline"] = tl
        if page.get("thumbnail"):
            prof["thumbnail"] = page["thumbnail"]
            prof["image_file"] = page.get("image")
        out[pid] = prof
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--profiles", choices=["auto", "always", "never"], default="auto",
                    help="auto refreshes player profiles once a day or when a new player appears")
    ap.add_argument("--from-file", help="parse a saved wikitext file instead of fetching (for testing)")
    args = ap.parse_args()

    config = load_config()
    if not source_enabled(config, "wikipedia"):
        print("wikipedia: disabled in config.json, skipping")
        return
    wcfg = config["sources"]["wikipedia"]

    if args.from_file:
        text, title, revid = open(args.from_file, encoding="utf-8").read(), wcfg["article"], None
    else:
        candidates = [wcfg["article"], *wcfg.get("fallback_articles", [])]
        pages = get_pages(candidates)
        page = next((pages[c] for c in candidates if c in pages), None)
        if not page:
            print("wikipedia: tournament article not found", file=sys.stderr)
            sys.exit(1)
        text, title, revid = page["text"], page["title"], page["revid"]
        (OUT / "raw").mkdir(parents=True, exist_ok=True)
        (OUT / "raw" / "tournament.wiki").write_text(text, encoding="utf-8")

    t = build_tournament(text, config)
    found = sum(1 for m in t["matches"] if m["p"][0] or m["p"][1])
    print(f"wikipedia: {title} rev {revid}: {t['bracket_blocks']} bracket blocks, "
          f"{t['table_matches']} table rows, {found} matches with players")

    previous = read_json(OUT / "tournament.json", {}) or {}
    if found == 0 and previous.get("matches"):
        print("wikipedia: parsed nothing, keeping the last good copy", file=sys.stderr)
        return

    stamp = iso(now_utc())
    doc = {"source": "wikipedia", "article": title, "revid": revid,
           "url": f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}",
           "licence": "CC BY-SA 4.0", **t}
    old_cmp = {k: v for k, v in previous.items() if k != "fetched_at"}
    if old_cmp != doc:
        doc_out = {"fetched_at": stamp, **doc}
        write_json(OUT / "tournament.json", doc_out)
        print("wikipedia: tournament.json updated")
    else:
        print("wikipedia: no change")

    if not wcfg.get("fetch_player_profiles", True) or args.profiles == "never":
        return
    players = {}
    for m in t["matches"]:
        for p in m["p"]:
            if p:
                players.setdefault(slugify(p["name"]), {"name": p["name"], "wiki": p.get("wiki", "")})
    prev_profiles = read_json(OUT / "players.json", {}) or {}
    prev_list = prev_profiles.get("players", {})
    age_ok = False
    if prev_profiles.get("fetched_at"):
        last = dt.datetime.fromisoformat(prev_profiles["fetched_at"].replace("Z", "+00:00"))
        age_ok = now_utc() - last < dt.timedelta(hours=20)
    missing = [pid for pid in players if pid not in prev_list]
    if args.profiles == "auto" and age_ok and not missing:
        return
    profiles = player_profiles(players, prev_list)
    write_json(OUT / "players.json", {"fetched_at": stamp, "players": profiles})
    print(f"wikipedia: {len(profiles)} player profiles saved")


if __name__ == "__main__":
    main()
