"""Explore: dump the Order of Merit data modules."""
from __future__ import annotations

from common import DATA
from fetch_wikipedia import api

OUT = DATA / "wiki" / "raw"


def main():
    titles = ["Module:DartsRankings/data/PDC Rankings", "Module:DartsRankings/data/PDC Pro Tour Rankings",
              "Module:DartsRankings/data/PDC Euro Tour Rankings", "Module:DartsRankings/data/PDC Rankings/doc"]
    data = api({"action": "query", "prop": "revisions", "rvprop": "content|timestamp", "rvslots": "main", "titles": "|".join(titles)})
    for p in data["query"]["pages"]:
        rev = (p.get("revisions") or [{}])[0]
        text = rev.get("slots", {}).get("main", {}).get("content", "")
        print(f"===== {p['title']} ({rev.get('timestamp')}, {len(text)} chars)")
        print(text[:2500])
        print("..... tail:")
        print(text[-600:])


if __name__ == "__main__":
    main()
