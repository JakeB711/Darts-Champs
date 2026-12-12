"""Fetch bookmaker match-winner odds for this tournament from OddsPapi.

The key is read only from the ODDSPAPI_API_KEY environment variable, which the GitHub Actions
workflow fills from the repo secret. It is never written to disk.

Only what the site needs is kept: for each match, the decimal prices for each player from a few
bookmakers. The site shows a single market probability with the margin removed, never raw odds.
Prices stop updating once a match starts, so finished matches keep their last pre-match price.

Writes data/odds/matches.json and data/odds/meta.json (request log for the budget).
"""
from __future__ import annotations

import datetime as dt
import os
import sys
import time

import requests

from common import DATA, iso, load_config, now_utc, read_json, source_enabled, write_json

OUT = DATA / "odds"
BASE = "https://api.oddspapi.io/v4"
DARTS = 19
WINNER = "191"
OUTCOMES = ("191", "192")  # participant 1, participant 2


class Budget:
    def __init__(self, meta: dict, cap: int):
        self.meta, self.cap = meta, cap
        cutoff = now_utc() - dt.timedelta(days=30)
        self.log = [t for t in meta.get("requests", []) if dt.datetime.fromisoformat(t.replace("Z", "+00:00")) > cutoff]

    def left(self) -> int:
        return self.cap - len(self.log)

    def spend(self):
        self.log.append(iso(now_utc()))
        self.meta["requests"] = self.log


def get(path: str, params: dict, key: str, budget: Budget):
    if budget.left() <= 0:
        raise RuntimeError(f"odds: request cap of {budget.cap} per 30 days reached")
    budget.spend()
    r = requests.get(f"{BASE}/{path}", params={**params, "apiKey": key}, timeout=30)
    time.sleep(1.2)
    if r.status_code == 404:
        return None
    if r.status_code in (401, 403, 429):
        body = r.text[:300].replace(key, "***")
        raise RuntimeError(f"odds: OddsPapi answered {r.status_code} for {path}: {body}")
    r.raise_for_status()
    return r.json()


def parse_time(s: str | None):
    if not s:
        return None
    try:
        return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def prices(odds: dict, books: list[str]) -> dict:
    """{book: [price p1, price p2]} for the books asked for, where both prices are live."""
    out = {}
    for slug, b in (odds.get("bookmakerOdds") or {}).items():
        if books and slug not in books:
            continue
        if b.get("suspended") or b.get("bookmakerIsActive") is False:
            continue
        outs = ((b.get("markets") or {}).get(WINNER) or {}).get("outcomes") or {}
        pair = []
        for oid in OUTCOMES:
            pl = ((outs.get(oid) or {}).get("players") or {}).get("0") or {}
            price = pl.get("price")
            pair.append(float(price) if isinstance(price, (int, float)) and price > 1 and pl.get("active", True) else None)
        if all(pair):
            out[slug] = pair
    return out


def main():
    config = load_config()
    if not source_enabled(config, "odds"):
        print("odds: disabled in config.json")
        return
    key = os.environ.get("ODDSPAPI_API_KEY", "").strip()
    if not key:
        print("odds: no ODDSPAPI_API_KEY secret, skipping")
        return
    ocfg = config["sources"]["odds"]
    meta = read_json(OUT / "meta.json", {}) or {}
    store = read_json(OUT / "matches.json", {}) or {}
    fixtures = store.get("fixtures", {})
    budget = Budget(meta, int(ocfg.get("request_cap_30_days", 1500)))
    now = now_utc()
    words = [w.lower() for w in ocfg.get("tournament_match", ["world championship"])]
    try:
        last_list = parse_time(meta.get("fixtures_fetched"))
        if not last_list or now - last_list > dt.timedelta(hours=float(ocfg.get("fixtures_every_hours", 3))):
            day = now.date()
            data = get("fixtures", {"sportId": DARTS, "from": day.isoformat(),
                                    "to": (day + dt.timedelta(days=3)).isoformat()}, key, budget) or []
            seen = 0
            for f in data if isinstance(data, list) else []:
                name = (f.get("tournamentName") or "").lower()
                if not all(w in name for w in words) or "women" in name:
                    continue
                seen += 1
                fid = str(f.get("fixtureId"))
                cur = fixtures.setdefault(fid, {})
                cur.update({"p": [f.get("participant1Name"), f.get("participant2Name")],
                            "start": f.get("startTime") or f.get("trueStartTime"),
                            "tournament": f.get("tournamentName"), "has_odds": bool(f.get("hasOdds"))})
            meta["fixtures_fetched"] = iso(now)
            print(f"odds: {seen} World Championship fixtures in the next 3 days")
        # Refresh prices for matches starting within the window, at most every few hours each.
        every = dt.timedelta(hours=float(ocfg.get("odds_every_hours", 4)))
        ahead = dt.timedelta(hours=float(ocfg.get("hours_ahead", 12)))
        books = ocfg.get("bookmakers") or []
        n = 0
        for fid, f in sorted(fixtures.items(), key=lambda kv: kv[1].get("start") or ""):
            start = parse_time(f.get("start"))
            if not start or start <= now or start - now > ahead or not f.get("has_odds", True):
                continue
            fetched = parse_time(f.get("fetched"))
            closing = start - now < dt.timedelta(hours=1)  # one last look just before the start
            if fetched and now - fetched < every and not (closing and now - fetched >= dt.timedelta(minutes=50)):
                continue
            data = get("odds", {"fixtureId": fid}, key, budget)
            if data:
                pr = prices(data, books)
                if pr:
                    f["books"] = pr
                    f["fetched"] = iso(now)
                    n += 1
        print(f"odds: prices updated for {n} matches; {budget.left()} requests left this 30 days")
        meta.pop("last_error", None)
    except (RuntimeError, requests.RequestException) as e:
        msg = str(e).replace(key, "***")  # a failed request's URL carries the key
        print(msg, file=sys.stderr)
        meta["last_error"] = {"at": iso(now), "message": msg[:300]}
    finally:
        # Drop fixtures that finished long ago without ever getting prices.
        cutoff = now - dt.timedelta(days=40)
        fixtures = {k: v for k, v in fixtures.items() if v.get("books") or (parse_time(v.get("start")) or now) > cutoff}
        write_json(OUT / "matches.json", {"provider": "OddsPapi", "fixtures": fixtures})
        write_json(OUT / "meta.json", meta)


if __name__ == "__main__":
    main()
