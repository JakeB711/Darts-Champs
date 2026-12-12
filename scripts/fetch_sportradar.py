"""Fetch match results and stats from the Sportradar Darts v2 API (Daily Summaries).

The key is read only from the SPORTRADAR_API_KEY environment variable, which the
GitHub Actions workflow fills from the repo secret. It is never written to disk.

Writes:
  data/sportradar/daily/YYYY-MM-DD.json  this tournament's matches that day, trimmed
  data/sportradar/meta.json             the season id found, and a log of requests for the budget
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sys
import time

import requests

from common import DATA, UK, iso, load_config, now_utc, read_json, source_enabled, write_json

OUT = DATA / "sportradar"
BASE = "https://api.sportradar.com/darts/{level}/v2/en"
BREAK_DAYS = {"2026-12-24", "2026-12-25", "2026-12-26"}


class Budget:
    """Counts requests over a rolling 30 days so the trial's 1,000 are never used up."""

    def __init__(self, meta: dict, cap: int):
        self.meta, self.cap = meta, cap
        cutoff = now_utc() - dt.timedelta(days=30)
        self.log = [t for t in meta.get("requests", []) if dt.datetime.fromisoformat(t.replace("Z", "+00:00")) > cutoff]

    def left(self) -> int:
        return self.cap - len(self.log)

    def spend(self):
        self.log.append(iso(now_utc()))
        self.meta["requests"] = self.log


def get(path: str, key: str, level: str, budget: Budget):
    if budget.left() <= 0:
        raise RuntimeError(f"request cap of {budget.cap} per 30 days reached")
    url = f"{BASE.format(level=level)}/{path}"
    budget.spend()
    r = requests.get(url, headers={"x-api-key": key, "accept": "application/json"}, timeout=30)
    time.sleep(1.1)  # the trial allows 1 request per second
    if r.status_code in (401, 403) and budget.left() > 0:
        # Older keys are accepted only as a query parameter.
        budget.spend()
        r = requests.get(url, params={"api_key": key}, headers={"accept": "application/json"}, timeout=30)
        time.sleep(1.1)
    if r.status_code == 429:
        raise RuntimeError("Sportradar rate limit hit (429)")
    if r.status_code in (401, 403):
        body = r.text[:300].replace(key, "***")
        raise RuntimeError(f"Sportradar refused the key ({r.status_code}) for {path}: {body}")
    r.raise_for_status()
    return r.json()


def is_our_event(summary: dict, scfg: dict, meta: dict) -> bool:
    ctx = summary.get("sport_event", {}).get("sport_event_context", {})
    season = ctx.get("season", {}) or {}
    if scfg.get("season_id"):
        return season.get("id") == scfg["season_id"]
    if meta.get("season_id"):
        return season.get("id") == meta["season_id"]
    name = " ".join([ctx.get("competition", {}).get("name", ""), season.get("name", ""),
                     ctx.get("category", {}).get("name", "")]).lower()
    want = [w.lower() for w in scfg.get("season_name_match", ["world", "championship"])]
    if not all(w in name for w in want):
        return False
    return "women" not in name and "youth" not in name and "wdf" not in name and "bdo" not in name


def trim(summary: dict) -> dict:
    """Keep only what the site uses."""
    ev = summary.get("sport_event", {})
    ctx = ev.get("sport_event_context", {})
    st = summary.get("sport_event_status", {})
    stats = {}
    for c in (summary.get("statistics", {}).get("totals", {}) or {}).get("competitors", []):
        stats[c.get("id")] = c.get("statistics", {})
    comps = []
    for c in ev.get("competitors", []):
        comps.append({"id": c.get("id"), "name": c.get("name"), "country_code": c.get("country_code"),
                      "qualifier": c.get("qualifier"), "seed": c.get("seed"),
                      "stats": stats.get(c.get("id"), {})})
    return {
        "id": ev.get("id"),
        "start_time": ev.get("start_time"),
        "round": (ctx.get("round") or {}).get("name"),
        "best_of": (ctx.get("mode") or {}).get("best_of"),
        "season_id": (ctx.get("season") or {}).get("id"),
        "competitors": comps,
        "status": st.get("status"),
        "match_status": st.get("match_status"),
        "home_score": st.get("home_score"),
        "away_score": st.get("away_score"),
        "winner_id": st.get("winner_id"),
        "periods": [[p.get("home_score"), p.get("away_score")] for p in st.get("period_scores", [])
                    if p.get("type", "set") == "set"],
    }


def fetch_day(day: str, key: str, scfg: dict, meta: dict, budget: Budget) -> bool:
    data = get(f"schedules/{day}/summaries.json", key, scfg.get("access_level", "trial"), budget)
    ours = [s for s in data.get("summaries", []) if is_our_event(s, scfg, meta)]
    seen = sorted({" | ".join([(s.get("sport_event", {}).get("sport_event_context", {}).get(k) or {}).get("name", "")
                               for k in ("category", "competition", "season")]) for s in data.get("summaries", [])})
    meta.setdefault("seen_competitions", {})[day] = seen[:40]
    print(f"sportradar: {day}: {len(data.get('summaries', []))} events in the feed from {len(seen)} competitions")
    if not ours:
        for n in seen[:15]:
            print(f"  seen: {n}")
    if ours and not meta.get("competition_id"):
        meta["competition_id"] = ours[0]["sport_event"]["sport_event_context"].get("competition", {}).get("id")
    if ours and not meta.get("season_id"):
        sid = ours[0]["sport_event"]["sport_event_context"]["season"]["id"]
        meta["season_id"] = sid
        meta["season_name"] = ours[0]["sport_event"]["sport_event_context"]["season"].get("name")
        print(f"sportradar: found season {sid} ({meta['season_name']})")
        ours = [s for s in data.get("summaries", []) if is_our_event(s, scfg, meta)]
    matches = [trim(s) for s in ours]
    changed = write_json(OUT / "daily" / f"{day}.json", {"date": day, "fetched_at": iso(now_utc()), "matches": matches}
                         if matches else {"date": day, "matches": []})
    print(f"sportradar: {day}: {len(matches)} matches ({sum(m['status'] in ('closed', 'ended') for m in matches)} finished)")
    return changed


def day_is_done(day: str) -> bool:
    saved = read_json(OUT / "daily" / f"{day}.json")
    if not saved or not saved.get("matches"):
        return False
    return all(m.get("status") in ("closed", "ended", "cancelled", "postponed") for m in saved["matches"])


def fetch_history(key: str, scfg: dict, meta: dict, budget: Budget, editions: int = 3):
    """Past World Championships from the same competition, for the records page. Fetched once and kept:
    about 1 request for the season list and 1 per edition."""
    path = OUT / "history.json"
    hist = read_json(path, {}) or {}
    comp = meta.get("competition_id")
    if not comp:
        print("sportradar: history needs the competition id, found on the first daily fetch")
        return
    level = scfg.get("access_level", "trial")
    if not hist.get("seasons_list"):
        data = get(f"competitions/{comp}/seasons.json", key, level, budget)
        hist["seasons_list"] = [{"id": x.get("id"), "name": x.get("name"), "year": x.get("year"),
                                 "start_date": x.get("start_date")} for x in data.get("seasons", [])]
    today = now_utc().date().isoformat()
    past = [x for x in hist["seasons_list"] if x["id"] != meta.get("season_id") and (x.get("start_date") or "9") < today]
    past.sort(key=lambda x: x.get("start_date") or "", reverse=True)
    hist.setdefault("editions", {})
    for season in past[:editions]:
        if hist["editions"].get(season["id"], {}).get("complete"):
            continue
        matches, start = [], 0
        while True:
            data = get(f"seasons/{season['id']}/summaries.json?start={start}&limit=100", key, level, budget)
            batch = data.get("summaries", [])
            matches += [trim(x) for x in batch]
            if len(batch) < 100 or start >= 1000:
                break
            start += 100
        hist["editions"][season["id"]] = {"name": season["name"], "year": season.get("year"),
                                          "start_date": season.get("start_date"), "matches": matches, "complete": True}
        print(f"sportradar: history: {season['name']}: {len(matches)} matches")
    hist["fetched_at"] = iso(now_utc())
    write_json(path, hist, compact=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="fetch one date (YYYY-MM-DD) whatever the schedule says")
    ap.add_argument("--backfill", action="store_true", help="fetch every past tournament day not saved as finished")
    ap.add_argument("--history", action="store_true", help="fetch past editions for the records page if not saved yet")
    args = ap.parse_args()

    config = load_config()
    if not source_enabled(config, "sportradar"):
        print("sportradar: disabled in config.json, skipping")
        return
    key = os.environ.get("SPORTRADAR_API_KEY", "").strip()
    if not key:
        print("sportradar: no SPORTRADAR_API_KEY secret yet, skipping")
        return
    scfg = config["sources"]["sportradar"]
    meta = read_json(OUT / "meta.json", {}) or {}
    budget = Budget(meta, int(scfg.get("request_cap_30_days", 900)))
    # After the key is refused, wait 6 hours before trying again so a bad key doesn't eat the budget.
    # A manual run (Actions > Run workflow) always tries.
    failed = meta.get("auth_failed_at")
    if failed and os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
        since = now_utc() - dt.datetime.fromisoformat(failed.replace("Z", "+00:00"))
        if since < dt.timedelta(hours=6):
            print("sportradar: key was refused less than 6 hours ago; skipping (run the workflow by hand to retry)")
            return
    tcfg = config["tournament"]
    start, end = dt.date.fromisoformat(tcfg["start_date"]), dt.date.fromisoformat(tcfg["end_date"])

    days: list[str] = []
    now_uk = now_utc().astimezone(UK)
    today = now_uk.date()
    if args.date:
        days = [args.date]
    elif args.backfill:
        d = start
        while d <= min(today, end):
            if d.isoformat() not in BREAK_DAYS and not day_is_done(d.isoformat()):
                days.append(d.isoformat())
            d += dt.timedelta(days=1)
    else:
        lo, hi = scfg.get("play_hours_uk", [12, 23])
        # Sessions can finish after midnight: until 01:00 keep checking the day before.
        if now_uk.hour < 1:
            days.append((today - dt.timedelta(days=1)).isoformat())
        elif lo <= now_uk.hour <= hi:
            days.append(today.isoformat())
        days = [d for d in days if start.isoformat() <= d <= end.isoformat()
                and d not in BREAK_DAYS and not day_is_done(d)]
        # The site updates every 10 minutes; the trial's 1,000 requests a month only stretch to about
        # one stats call every 15 minutes in play, so space them out (more when the budget runs low).
        gap = int(scfg.get("min_minutes_between", 15)) * (2 if budget.left() < 150 else 1)
        last = max(budget.log) if budget.log else None
        if days and last and now_utc() - dt.datetime.fromisoformat(last.replace("Z", "+00:00")) < dt.timedelta(minutes=gap):
            print(f"sportradar: last call under {gap} minutes ago; stats refresh on a later run")
            days = []
        # A finished day can still have matches later on: only skip when its last match has finished
        # and it is past 23:00.
    try:
        for d in days:
            fetch_day(d, key, scfg, meta, budget)
        hist = read_json(OUT / "history.json", {}) or {}
        incomplete = not hist.get("editions") or any(not e.get("complete") for e in hist["editions"].values())
        if args.history or (meta.get("competition_id") and incomplete):
            fetch_history(key, scfg, meta, budget)
        meta.pop("auth_failed_at", None)
        meta.pop("last_error", None)
    except RuntimeError as e:
        print(f"sportradar: {e}", file=sys.stderr)
        meta["last_error"] = {"at": iso(now_utc()), "message": str(e).replace(key, "***")[:300]}
        if "refused the key" in str(e):
            meta["auth_failed_at"] = iso(now_utc())
    except requests.RequestException as e:
        print(f"sportradar: request failed: {e}", file=sys.stderr)
        meta["last_error"] = {"at": iso(now_utc()), "message": f"request failed: {type(e).__name__}"}
    finally:
        meta["requests_last_30_days"] = len(budget.log)
        write_json(OUT / "meta.json", meta)
    if not days:
        print("sportradar: nothing to fetch right now")
    print(f"sportradar: {len(budget.log)} requests in the last 30 days (cap {budget.cap})")


if __name__ == "__main__":
    main()
