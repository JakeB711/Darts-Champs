"""Collect past PDC results from Wikipedia's tournament articles, for the Elo ratings.

Reads the knockout brackets ({{16TeamBracket}}, {{#invoke:bracket|...}} and the like) of the
majors and European Tour events since 2018. Round-robin and group tables are skipped.

Writes data/elo/history.json: one entry per article with its matches. An article is fetched once,
so later runs cost nothing; titles Wikipedia doesn't have are remembered and retried after a week.

Wikipedia text is CC BY-SA 4.0.
"""
from __future__ import annotations

import argparse
import datetime as dt
import re

from common import DATA, iso, name_key, now_utc, read_json, write_json
import wikitext as wt
from fetch_wikipedia import get_pages, parse_player, score_value, BRACKET_PARAM

OUT = DATA / "elo" / "history.json"

# (title pattern, event key, month it usually ends, sets or legs by default)
EVENTS = [
    ("{y} PDC World Darts Championship", "WC", 0.5, "sets"),
    ("{y} Masters (darts)", "Masters", 1.5, "legs"),
    ("{y} UK Open", "UK Open", 3, "legs"),
    ("{y} Premier League Darts", "Premier League", 5, "legs"),
    ("{y} PDC World Cup of Darts", None, 6, "legs"),  # pairs: skipped
    ("{y} World Matchplay", "World Matchplay", 7, "legs"),
    ("{y} World Series of Darts Finals", "World Series Finals", 9, "legs"),
    ("{y} World Grand Prix (darts)", "World Grand Prix", 10, "sets"),
    ("{y} European Championship (darts)", "European Championship", 10.5, "legs"),
    ("{y} Grand Slam of Darts", "Grand Slam", 11, "legs"),
    ("{y} Players Championship Finals", "Players Championship Finals", 11.5, "legs"),
]
EURO_TOUR = ["European Darts Open", "German Darts Championship", "German Darts Grand Prix", "German Darts Open",
             "German Darts Masters", "Dutch Darts Championship", "Austrian Darts Open", "International Darts Open",
             "European Darts Grand Prix", "European Darts Matchplay", "European Darts Trophy",
             "Hungarian Darts Trophy", "Belgian Darts Open", "Belgian Darts Championship", "Baltic Sea Darts Open",
             "Czech Darts Open", "Flanders Darts Trophy", "Swiss Darts Trophy", "Poland Darts Open",
             "Danish Darts Open", "Gibraltar Darts Trophy", "Austrian Darts Championship"]
for name in EURO_TOUR:
    EVENTS.append((f"{{y}} {name}", "European Tour", 6, "legs"))

FIRST_YEAR = 2018
PARSER_VERSION = 3
BAD_NAME = re.compile(r"(?i)^(pdc ?flag|flag\w*|dartsflag)$")
BEST_OF = re.compile(r"best of (\d+) (sets|legs)", re.I)
FIRST_TO = re.compile(r"first to (\d+) (sets|legs)", re.I)


def titles_for(last_year: int) -> dict[str, tuple]:
    out = {}
    for y in range(FIRST_YEAR, last_year + 1):
        for pat, key, month, unit in EVENTS:
            if key:
                out[pat.format(y=y)] = (key, y, month, unit)
    return out


def round_format(label: str, default_unit: str):
    """'Quarter-finals (best of 19 legs)' -> ('legs', 10)."""
    m = BEST_OF.search(label or "")
    if m:
        return m.group(2).lower(), int(m.group(1)) // 2 + 1
    m = FIRST_TO.search(label or "")
    if m:
        return m.group(2).lower(), int(m.group(1))
    return None, None


STAGES = ["preliminary", "first round", "last 128", "second round", "last 64", "third round", "last 32",
          "fourth round", "last 16", "quarter", "semi", "final"]


def stage_of(label: str):
    low = (label or "").lower()
    for i, word in enumerate(STAGES):
        if word in low:
            return i
    return None


def matches_from_article(text: str, default_unit: str) -> list[dict]:
    """Every decided match in the article's knockout brackets, in round order."""
    out, seen = [], set()
    for t in wt.templates(wt.clean(text), top_level_only=False):
        rounds: dict[int, dict[int, dict]] = {}
        for k, v in t.params.items():
            m = BRACKET_PARAM.match(k.strip())
            if not m or m.group(4):
                continue
            slot = rounds.setdefault(int(m.group(1)), {}).setdefault(int(m.group(3)), {})
            slot[m.group(2).lower()] = v
        if not rounds or t.start in seen:
            continue
        seen.add(t.start)
        n_rounds = max(rounds)
        for rd in sorted(rounds):
            label = wt.plain(t.params.get(f"RD{rd}", ""))
            unit, first_to = round_format(label, default_unit)
            slots = rounds[rd]
            idxs = sorted(slots)
            for a, b in zip(idxs[0::2], idxs[1::2]):
                pa, pb = parse_player(slots[a].get("team", "")), parse_player(slots[b].get("team", ""))
                sa, sb = score_value(slots[a].get("score", "")), score_value(slots[b].get("score", ""))
                if not pa or not pb or not isinstance(sa, int) or not isinstance(sb, int) or sa == sb:
                    continue
                if BAD_NAME.match(pa["name"]) or BAD_NAME.match(pb["name"]):
                    if not getattr(matches_from_article, "warned", False):
                        print(f"    unparsed name cell: {slots[a].get('team', '')[:200]!r}")
                        matches_from_article.warned = True
                    continue
                seeds = []
                for s in (slots[a], slots[b]):
                    raw = wt.plain(s.get("seed", ""))
                    seeds.append(int(raw) if raw.isdigit() else None)
                out.append({
                    "block": t.start, "rd": rd, "rounds_in_block": n_rounds, "label": label,
                    "unit": unit or ("sets" if default_unit == "sets" and max(sa, sb) <= 7 else "legs"),
                    "first_to": first_to,
                    "p": [pa["name"], pb["name"]], "k": [name_key(pa["name"]), name_key(pb["name"])],
                    "score": [sa, sb], "avg": [pa.get("avg"), pb.get("avg")],
                    "seed": [seeds[0] or pa.get("seed"), seeds[1] or pb.get("seed")],
                })
    # Order by stage when every round is labelled (sections then finals, e.g. the World Championship),
    # otherwise by bracket and round as they appear.
    stages = [stage_of(m["label"]) for m in out]
    if out and all(s is not None for s in stages):
        order = sorted(range(len(out)), key=lambda i: (stages[i], out[i]["block"]))
    else:
        order = sorted(range(len(out)), key=lambda i: (out[i]["block"], out[i]["rd"]))
    out = [out[i] for i in order]
    # A final-stage bracket often repeats the quarter-finals that end each section's bracket.
    seen_m, unique = set(), []
    for m in out:
        key = (tuple(sorted(m["k"])), tuple(sorted(m["score"])))
        if key in seen_m:
            continue
        seen_m.add(key); unique.append(m)
    out = unique
    for m in out:
        m["stage"] = stage_of(m["label"])
        del m["block"]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="fetch every article again")
    args = ap.parse_args()
    hist = read_json(OUT, {}) or {}
    arts = hist.get("articles", {})
    today = now_utc().date()
    wanted = titles_for(today.year)
    from common import load_config
    current = load_config()["sources"]["wikipedia"]["article"]
    wanted.pop(current, None)  # the tournament in play comes from the live data instead
    week_ago = (now_utc() - dt.timedelta(days=7)).isoformat()
    todo = []
    for title, (key, year, month, unit) in wanted.items():
        a = arts.get(title)
        # This season's events may still be in play: refetch anything from this year after a day.
        fresh_enough = a and (a.get("year", 0) < today.year or a.get("fetched", "") > (now_utc() - dt.timedelta(days=1)).isoformat())
        bad = a and (a.get("parser", 0) < PARSER_VERSION or any(BAD_NAME.match(n) for m in a.get("matches", []) for n in m["p"]))
        if args.refresh or bad or not a or (a.get("missing") and a.get("fetched", "") < week_ago) or not fresh_enough:
            todo.append(title)
    print(f"history: {len(wanted)} articles known, {len(todo)} to fetch")
    if todo:
        pages = get_pages(todo)
        for title in todo:
            key, year, month, unit = wanted[title]
            page = pages.get(title)
            if not page:
                arts[title] = {"event": key, "year": year, "month": month, "missing": True, "fetched": iso(now_utc())}
                continue
            matches_from_article.warned = False
            ms = matches_from_article(page["text"], unit)
            arts[title] = {"event": key, "year": year, "month": month, "revid": page["revid"],
                           "fetched": iso(now_utc()), "matches": ms, "parser": PARSER_VERSION}
            print(f"  {title}: {len(ms)} matches")
    n = sum(len(a.get("matches", [])) for a in arts.values())
    print(f"history: {sum(1 for a in arts.values() if not a.get('missing'))} articles, {n} matches")
    write_json(OUT, {"articles": dict(sorted(arts.items(), key=lambda kv: (kv[1]['year'], kv[1]['month'], kv[0])))}, compact=True)


if __name__ == "__main__":
    main()
