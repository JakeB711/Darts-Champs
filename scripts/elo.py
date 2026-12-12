"""Elo ratings for darts players, a match-win model built on them, and a whole-tournament simulation.

Ratings work at the level of a leg: the rating gap gives the chance of winning one leg,
p_leg = 1 / (1 + 10^(-gap / S)). A set is a race to 3 legs, and a match is a race to the
winning number of legs or sets. After each match both ratings move by K x (share of legs or sets
won - share expected), scaled by the square root of the number played, so a 10-2 win counts for
more than 6-5. Players new to the data start lower and move faster.

The tournament in play adds form: each player's average at this tournament against the field's,
shrunk toward zero for players with few matches, converted to rating points.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

from common import DATA, read_json


@dataclass
class Params:
    K: float = 16.0        # rating points per unit of (actual - expected) share, per sqrt(legs played)
    S: float = 400.0       # rating gap that makes a leg 10:1
    init: float = 1450.0   # where a player new to the data starts
    new_k: float = 2.0     # K multiplier for a player's first `new_n` matches
    new_n: int = 10
    form: float = 6.0      # rating points per point of 3-dart average above the field, at this tournament
    form_shrink: float = 2.0  # matches of prior weight when averaging a player's form
    upset_floor: float = 0.0  # final probability p -> floor/2 + (1 - floor) p
    sets_damp: float = 1.0    # in set play, the leg edge counts this much (sets aren't independent races)
    avg_weight: float = 0.0   # rating points per point of a player's long-run 3-dart average above avg_centre
    avg_decay: float = 0.95   # how much each older match's average still counts (per match)
    avg_prior_n: float = 3.0  # matches of prior weight at avg_centre for a player's average
    avg_centre: float = 88.0

    @classmethod
    def from_dict(cls, d: dict | None) -> "Params":
        p = cls()
        for k, v in (d or {}).items():
            if hasattr(p, k):
                setattr(p, k, type(getattr(p, k))(v))
        return p


def race(k: int, p: float) -> float:
    """Chance of reaching k wins first when each point is won with probability p."""
    if k <= 0:
        return 0.5
    total, c = 0.0, 1.0
    for j in range(k):
        if j > 0:
            c = c * (k - 1 + j) / j
        total += c * p ** k * (1 - p) ** j
    return total


@dataclass
class Elo:
    params: Params = field(default_factory=Params)
    rating: dict = field(default_factory=dict)
    played: dict = field(default_factory=dict)
    names: dict = field(default_factory=dict)
    last_seen: dict = field(default_factory=dict)
    avg: dict = field(default_factory=dict)  # k -> (weighted mean average, weight)

    def r(self, k: str) -> float:
        return self.rating.get(k, self.params.init)

    def scoring(self, k: str) -> float:
        """A player's long-run 3-dart average, weighted to recent matches, shrunk toward avg_centre."""
        pr = self.params
        m, w = self.avg.get(k, (pr.avg_centre, 0.0))
        return (m * w + pr.avg_centre * pr.avg_prior_n) / (w + pr.avg_prior_n)

    def strength(self, k: str) -> float:
        """Elo plus the scoring rating, in rating points: what predictions use."""
        pr = self.params
        return self.r(k) + (pr.avg_weight * (self.scoring(k) - pr.avg_centre) if pr.avg_weight else 0.0)

    def observe_avg(self, k: str, avg):
        if not isinstance(avg, (int, float)) or not 50 < avg < 130:
            return
        m, w = self.avg.get(k, (0.0, 0.0))
        w2 = w * self.params.avg_decay
        self.avg[k] = ((m * w2 + avg) / (w2 + 1), w2 + 1)

    def p_leg(self, ra: float, rb: float) -> float:
        return 1.0 / (1.0 + 10 ** (-(ra - rb) / self.params.S))

    def match_prob(self, ra: float, rb: float, unit: str, first_to: int) -> float:
        pl = self.p_leg(ra, rb)
        pu = race(3, 0.5 + self.params.sets_damp * (pl - 0.5)) if unit == "sets" else pl
        p = race(first_to, pu)
        f = self.params.upset_floor
        return f / 2 + (1 - f) * p

    def update(self, ka: str, kb: str, sa: int, sb: int, unit: str, ra: float | None = None, rb: float | None = None):
        """Move both ratings after a result. ra/rb override the ratings used for the expectation (form)."""
        pr = self.params
        ra = self.r(ka) if ra is None else ra
        rb = self.r(kb) if rb is None else rb
        pl = self.p_leg(ra, rb)
        exp = race(3, pl) if unit == "sets" else pl
        n = sa + sb
        if n <= 0:
            return
        delta = (sa / n - exp) * math.sqrt(n)
        for k, sign in ((ka, 1), (kb, -1)):
            kk = pr.K * (pr.new_k if self.played.get(k, 0) < pr.new_n else 1.0)
            self.rating[k] = self.r(k) + sign * kk * delta
            self.played[k] = self.played.get(k, 0) + 1


class Form:
    """3-dart averages at one tournament, turned into rating points."""

    def __init__(self, params: Params):
        self.params = params
        self.avgs: dict[str, list[float]] = {}

    def add(self, k: str, avg):
        if isinstance(avg, (int, float)) and 50 < avg < 130:
            self.avgs.setdefault(k, []).append(float(avg))

    def bonus(self, k: str) -> float:
        pr = self.params
        if not pr.form:
            return 0.0
        all_avgs = [a for v in self.avgs.values() for a in v]
        mine = self.avgs.get(k, [])
        if len(all_avgs) < 8 or not mine:
            return 0.0
        field_mean = sum(all_avgs) / len(all_avgs)
        dev = (sum(mine) / len(mine) - field_mean) * len(mine) / (len(mine) + pr.form_shrink)
        return pr.form * dev


def history_events() -> list[dict]:
    """Past events in the order they were played."""
    hist = read_json(DATA / "elo" / "history.json", {}) or {}
    arts = [dict(a, title=t) for t, a in hist.get("articles", {}).items() if a.get("matches")]
    arts.sort(key=lambda a: (a["year"], a["month"], a["title"]))
    return arts


def first_to_of(m: dict) -> int:
    return m.get("first_to") or max(m["score"])


def run_history(params: Params, events: list[dict] | None = None, until: tuple | None = None) -> Elo:
    """Ratings after every past event (before `until` = (year, month), if given)."""
    elo = Elo(params)
    for ev in events if events is not None else history_events():
        if until and (ev["year"], ev["month"]) >= until:
            break
        form = Form(params)
        for m in ev["matches"]:
            ka, kb = m["k"]
            ra, rb = elo.strength(ka) + form.bonus(ka), elo.strength(kb) + form.bonus(kb)
            elo.update(ka, kb, m["score"][0], m["score"][1], m["unit"], ra, rb)
            form.add(ka, m["avg"][0]); form.add(kb, m["avg"][1])
            elo.observe_avg(ka, m["avg"][0]); elo.observe_avg(kb, m["avg"][1])
            for k, nm in ((ka, m["p"][0]), (kb, m["p"][1])):
                elo.names[k] = nm
                elo.last_seen[k] = ev["year"]
    return elo


# ------------------------------------------------------------------ whole-tournament simulation

def simulate(order: list[str], matches: dict, rating: dict, prob, runs: int = 10000, seed: int = 2027) -> dict:
    """Play the rest of the bracket `runs` times.

    order: match ids, earlier rounds first, e.g. R1-1 .. F-1
    matches[id]: {"round", "index", "p": [pid|None, pid|None], "winner": 0|1|None}
    prob(pa, pb, round) -> chance pa beats pb
    Returns {pid: {round_key: share of runs reaching that round, "W": share winning}}.
    """
    rng = random.Random(seed)
    rounds = []
    for mid in order:
        r = matches[mid]["round"]
        if r not in rounds:
            rounds.append(r)
    cache: dict = {}
    reach: dict = {}
    feeders = {}
    for mid in order:
        m = matches[mid]
        ri = rounds.index(m["round"])
        if ri > 0:
            prev = rounds[ri - 1]
            feeders[mid] = (f"{prev}-{2 * m['index'] + 1}", f"{prev}-{2 * m['index'] + 2}")
    for _ in range(runs):
        win: dict = {}
        for mid in order:
            m = matches[mid]
            if mid in feeders:
                fa, fb = feeders[mid]
                sides = [m["p"][0] or win.get(fa), m["p"][1] or win.get(fb)]
            else:
                sides = list(m["p"])
            for s in sides:
                if s:
                    d = reach.setdefault(s, {})
                    d[m["round"]] = d.get(m["round"], 0) + 1
            a, b = sides
            if m.get("winner") in (0, 1) and m["p"][m["winner"]]:
                win[mid] = m["p"][m["winner"]]
                continue
            if not a or not b:
                win[mid] = a or b
                continue
            key = (a, b, m["round"])
            if key not in cache:
                cache[key] = prob(a, b, m["round"])
            win[mid] = a if rng.random() < cache[key] else b
        champ = win.get(order[-1])
        if champ:
            d = reach.setdefault(champ, {})
            d["W"] = d.get("W", 0) + 1
    return {pid: {k: round(v / runs, 4) for k, v in d.items()} for pid, d in reach.items()}
