"""Fill a scratch data folder with a fake tournament (Wikipedia + Sportradar + profiles) for previewing the site.
Usage: DARTS_DATA_DIR=/tmp/demo/data python3 tests/make_demo.py"""
import json, os, random, subprocess, sys
from pathlib import Path
here = Path(__file__).resolve().parent
root = here.parent
data = Path(os.environ["DARTS_DATA_DIR"])
env = dict(os.environ)
wiki = subprocess.run([sys.executable, str(here / "make_fixture.py")], capture_output=True, text=True).stdout
(data / "wiki").mkdir(parents=True, exist_ok=True)
Path("/tmp/fixture.wiki").write_text(wiki)
subprocess.run([sys.executable, str(root / "scripts/fetch_wikipedia.py"), "--from-file", "/tmp/fixture.wiki", "--profiles", "never"], env=env, check=True)
t = json.loads((data / "wiki/tournament.json").read_text())
random.seed(3)
days = {}
for m in t["matches"]:
    if not (m["p"][0] and m["p"][1] and m.get("date")):
        continue
    done = isinstance(m["score"][0], int) and max(m["score"]) >= 3
    comps = []
    for side, p in enumerate(m["p"]):
        first, last = p["name"].split(" ", 1)
        avg = p.get("avg") or round(random.uniform(85, 100), 2)
        comps.append({"id": f"sr:competitor:{abs(hash(p['name']))%99999}", "name": f"{last}, {first}", "country_code": p["country"],
                      "qualifier": "home" if side == 0 else "away",
                      "stats": {"average_3_darts": avg, "scores_180s": random.randint(0, 9), "scores_140s_plus": random.randint(3, 15),
                                "scores_100s_plus": random.randint(10, 30), "checkout_percentage": round(random.uniform(25, 55), 1),
                                "highest_checkout": random.choice([80, 96, 100, 110, 121, 132, 141, 154, 160, 170]),
                                "checkouts_100s_plus": random.randint(0, 3), "checkouts": random.randint(5, 14)} if done else {}})
    w = None
    if done:
        w = comps[0]["id"] if m["score"][0] > m["score"][1] else comps[1]["id"]
    days.setdefault(m["date"], []).append({"id": f"sr:sport_event:{m['id']}", "start_time": f"{m['date']}T19:00:00+00:00",
        "round": {"R1": "round_of_128", "R2": "round_of_64"}[m["round"]], "competitors": comps,
        "status": "closed" if done else "not_started", "home_score": m["score"][0] if done else None,
        "away_score": m["score"][1] if done else None, "winner_id": w, "periods": m.get("sets") or []})
for d, ms in days.items():
    p = data / "sportradar/daily" / f"{d}.json"; p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"date": d, "fetched_at": f"{d}T23:00:00Z", "matches": ms}))
(data / "sportradar/meta.json").write_text(json.dumps({"season_id": "sr:season:1", "requests_last_30_days": 61}))
profiles = {}
for m in t["matches"]:
    for p in m["p"]:
        if p:
            pid = "-".join(p["name"].lower().split())
            profiles[pid] = {"wiki_title": p["wiki"], "nickname": "The " + random.choice(["Nuke", "Machine", "Iceman", "Bullet", "Power"]),
                "birth_date": f"19{random.randint(70, 99)}-0{random.randint(1, 9)}-1{random.randint(0, 9)}", "hometown": "Somewhere, England",
                "darts": f"{random.choice([21, 22, 23, 24, 25])}g {random.choice(['Target', 'Winmau', 'Red Dragon', 'Unicorn'])} Signature",
                "throws": random.choice(["Right-handed", "Left-handed"]), "walk_on": '"Song" by Artist', "current_rank": random.randint(1, 120),
                "timeline": {"years": ["2021", "2022", "2023", "2024", "2025", "2026"],
                             "rows": [{"event": e, "results": [random.choice(["", "1R", "2R", "3R", "QF", "SF", "F", "W", "DNQ"]) for _ in range(6)]}
                                      for e in ["World Championship", "World Matchplay", "World Grand Prix", "Grand Slam", "Players Championship Finals", "Premier League"]]}}
(data / "wiki/players.json").write_text(json.dumps({"fetched_at": "2026-12-12T06:00:00Z", "players": profiles}))
env["SPORTRADAR_API_KEY"] = ""
subprocess.run([sys.executable, str(root / "scripts/build.py")], env=env, check=True)
