"""Explore: which Wikipedia modules hold the PDC Order of Merit data. Prints what it finds."""
from __future__ import annotations

from common import DATA
from fetch_wikipedia import api

OUT = DATA / "wiki" / "raw"


def main():
    for prefix in ("DartsRankings", "PDC", "Darts"):
        data = api({"action": "query", "list": "allpages", "apnamespace": "828", "apprefix": prefix, "aplimit": "100"})
        titles = [p["title"] for p in data.get("query", {}).get("allpages", [])]
        print(f"modules {prefix}*: {titles}")
    data = api({"action": "query", "list": "allpages", "apnamespace": "10", "apprefix": "PDC", "aplimit": "100"})
    print("templates PDC*:", [p["title"] for p in data.get("query", {}).get("allpages", [])])
    data = api({"action": "query", "list": "allpages", "apnamespace": "0", "apprefix": "2026 PDC", "aplimit": "100"})
    print("articles 2026 PDC*:", [p["title"] for p in data.get("query", {}).get("allpages", [])])
    data = api({"action": "query", "list": "allpages", "apnamespace": "0", "apprefix": "2026 Players Championship", "aplimit": "100"})
    print("articles 2026 Players Championship*:", [p["title"] for p in data.get("query", {}).get("allpages", [])])


if __name__ == "__main__":
    main()
