"""Fetch the PDC Order of Merit (prize money ranking) from Wikipedia.

Wikipedia keeps the official ranking in Module:DartsRankings/data/PDC Rankings, which its
editors copy from the PDPA/PDC tables every week or so. The Order of Merit is each player's prize
money from ranking events over a rolling two years, not a calendar year.

Writes data/wiki/order_of_merit.json. Checks at most every 6 hours (one API call).
"""
from __future__ import annotations

import datetime as dt
import re

from common import DATA, iso, now_utc, read_json, write_json
from fetch_wikipedia import api

OUT = DATA / "wiki" / "order_of_merit.json"
MODULE = "Module:DartsRankings/data/PDC Rankings"
ROW = re.compile(r'\{\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*"£([\d,]+)"\s*\}')
DATE = re.compile(r"data\.updated\s*=\s*\{\s*day\s*=\s*(\d+)\s*,\s*month\s*=\s*'(\w+)'\s*,\s*year\s*=\s*(\d{4})")
URL = re.compile(r'url\s*=\s*"([^"]+)"')


def parse(text: str) -> dict:
    # Only the current table: the module may also keep the previous one (rankingsOld) further down.
    start = text.find("data.rankings")
    end = text.find("rankingsOld", start)
    body = text[start:end if end > 0 else None]
    rows = []
    for n, r, m in ROW.findall(body):
        if rows and int(r) < rows[-1]["rank"]:
            break  # the previous week's table starts again from 1
        rows.append({"name": n, "rank": int(r), "money": int(m.replace(",", ""))})
    d = DATE.search(text)
    u = URL.search(text)
    return {"updated": f"{d.group(1)} {d.group(2)} {d.group(3)}" if d else None,
            "source_url": u.group(1) if u else None, "rankings": rows}


def main():
    cur = read_json(OUT, {}) or {}
    last = cur.get("fetched")
    if last and now_utc() - dt.datetime.fromisoformat(last.replace("Z", "+00:00")) < dt.timedelta(hours=6):
        print("order of merit: checked recently")
        return
    data = api({"action": "query", "prop": "revisions", "rvprop": "content|ids", "rvslots": "main", "titles": MODULE})
    page = data["query"]["pages"][0]
    rev = (page.get("revisions") or [{}])[0]
    text = rev.get("slots", {}).get("main", {}).get("content", "")
    out = parse(text)
    if len(out["rankings"]) < 64:
        print(f"order of merit: only {len(out['rankings'])} rows parsed, keeping the old file")
        return
    out.update({"revid": rev.get("revid"), "fetched": iso(now_utc())})
    write_json(OUT, out)
    print(f"order of merit: {len(out['rankings'])} players, updated {out['updated']}")


if __name__ == "__main__":
    main()
