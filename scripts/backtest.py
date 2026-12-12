"""Tune the Elo model on past events, then test it on World Championships it never saw.

Tuning uses every match from 2021 up to the 2025 World Championship (log loss of each match's
prediction made before it was played). The 2025 and 2026 World Championships are then predicted
match by match and compared with the site's first, simple model (seed + averages at the
tournament). Writes data/elo/backtest.json and prints a summary.
"""
from __future__ import annotations

import itertools
import json
import math

from common import DATA, write_json
from elo import Elo, Form, Params, first_to_of, history_events, race

TUNE_FROM = (2021, 0)
TUNE_UNTIL = (2025, 0.5)   # the 2025 World Championship (Dec 2024 - Jan 2025) and later are held out
TESTS = ["2025 PDC World Darts Championship", "2026 PDC World Darts Championship"]


def predict_all(params: Params, events: list[dict]):
    """(event, match, p side 0 wins) for every match, each predicted before it is played."""
    elo = Elo(params)
    out = []
    for ev in events:
        form = Form(params)
        for m in ev["matches"]:
            ka, kb = m["k"]
            ra, rb = elo.r(ka) + form.bonus(ka), elo.r(kb) + form.bonus(kb)
            p = elo.match_prob(ra, rb, m["unit"], first_to_of(m))
            out.append((ev, m, p))
            elo.update(ka, kb, m["score"][0], m["score"][1], m["unit"], ra, rb)
            form.add(ka, m["avg"][0]); form.add(kb, m["avg"][1])
    return out


def metrics(rows):
    """rows: (p side 0 wins, side 0 won)"""
    if not rows:
        return None
    eps = 1e-6
    brier = sum((p - y) ** 2 for p, y in rows) / len(rows)
    ll = -sum(math.log(max(eps, p if y else 1 - p)) for p, y in rows) / len(rows)
    acc = sum(0.5 if p == 0.5 else float((p > 0.5) == bool(y)) for p, y in rows) / len(rows)
    return {"n": len(rows), "brier": round(brier, 4), "log_loss": round(ll, 4), "accuracy": round(acc, 3)}


def old_model(ev):
    """The site's first model: seed prior, shrunk toward the player's averages so far at the tournament."""
    avgs: dict = {}
    out = []
    for m in ev["matches"]:
        def rating(i):
            seed = m["seed"][i]
            prior = 99.5 - 2.4 * math.log(seed) if seed else 86.0
            a = avgs.get(m["k"][i], [])
            return (prior * 2 + sum(a)) / (2 + len(a))
        pl = 1 / (1 + math.exp(-(rating(0) - rating(1)) / 9))
        p = 0.04 + 0.92 * race(first_to_of(m), race(3, pl) if m["unit"] == "sets" else pl)
        out.append((p, m["score"][0] > m["score"][1]))
        for i in (0, 1):
            if isinstance(m["avg"][i], (int, float)):
                avgs.setdefault(m["k"][i], []).append(m["avg"][i])
    return out


def main():
    events = history_events()
    n_matches = sum(len(e["matches"]) for e in events)
    print(f"backtest: {len(events)} events, {n_matches} matches, {events[0]['year']}-{events[-1]['year']}")
    grid = {"K": [3, 4, 6, 8, 12], "form": [0, 2, 4, 6], "new_k": [1, 2], "upset_floor": [0.04, 0.08, 0.12],
            "sets_damp": [1.0, 0.8, 0.6]}
    results = []
    for combo in itertools.product(*grid.values()):
        params = Params.from_dict(dict(zip(grid.keys(), combo)))
        rows = [(p, m["score"][0] > m["score"][1]) for ev, m, p in predict_all(params, events)
                if TUNE_FROM <= (ev["year"], ev["month"]) < TUNE_UNTIL]
        results.append((metrics(rows)["log_loss"], dict(zip(grid.keys(), combo))))
    results.sort(key=lambda r: r[0])
    best = results[0][1]
    print("best on tuning window:", results[0])
    for r in results[:5]:
        print("  ", r)
    params = Params.from_dict(best)
    preds = predict_all(params, events)
    report = {"params": best, "tuning_log_loss": results[0][0], "tests": {}}
    for title in TESTS:
        ev = next((e for e in events if e["title"] == title), None)
        if not ev:
            print(f"{title}: not in the history")
            continue
        new_rows = [(p, m["score"][0] > m["score"][1]) for e, m, p in preds if e is ev]
        no_form = Params.from_dict({**best, "form": 0})
        nf_rows = [(p, m["score"][0] > m["score"][1]) for e, m, p in predict_all(no_form, events) if e["title"] == title]
        res = {"elo": metrics(new_rows), "elo_without_form": metrics(nf_rows), "old_model": metrics(old_model(ev)),
               "coin_flip": metrics([(0.5, y) for _, y in new_rows]),
               "calibration": calibration(new_rows)}
        report["tests"][title] = res
        print(f"{title}:")
        for k in ("elo", "elo_without_form", "old_model", "coin_flip"):
            print(f"  {k:18s} {res[k]}")
        print("  calibration (pred bin, n, actual):", res["calibration"])
    write_json(DATA / "elo" / "backtest.json", report)


def calibration(rows):
    bins = {}
    for p, y in rows:
        fav_p, fav_won = (p, y) if p >= 0.5 else (1 - p, not y)
        b = min(9, int(fav_p * 10))
        n, w = bins.get(b, (0, 0))
        bins[b] = (n + 1, w + fav_won)
    return [[f"{b * 10}-{b * 10 + 10}%", n, round(w / n, 2)] for b, (n, w) in sorted(bins.items())]


if __name__ == "__main__":
    main()
