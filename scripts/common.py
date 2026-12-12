"""Shared helpers for the fetchers and the site builder."""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import unicodedata
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("DARTS_DATA_DIR") or ROOT / "data")
UK = ZoneInfo("Europe/London")

ROUND_KEYS = ["R1", "R2", "R3", "R4", "QF", "SF", "F"]
# Matches in each round for a 128-player knockout.
ROUND_SIZES = {k: 64 >> i for i, k in enumerate(ROUND_KEYS)}

USER_AGENT = "darts-champs-dashboard/1.0 (https://github.com/jakeb711/darts-champs)"


def load_config() -> dict:
    return json.loads((ROOT / "config.json").read_text(encoding="utf-8"))


def source_enabled(config: dict, name: str) -> bool:
    """A source runs only if config.json enables it. The env var lets a run switch one off."""
    if os.environ.get(f"DISABLE_{name.upper()}") == "1":
        return False
    return bool(config.get("sources", {}).get(name, {}).get("enabled"))


def now_utc() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso(ts: dt.datetime) -> str:
    return ts.astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, data, compact: bool = False) -> bool:
    """Write JSON only when the content changed, so git sees no noise. Returns True if written."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=False)
    else:
        text = json.dumps(data, ensure_ascii=False, indent=1, sort_keys=False)
    text += "\n"
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return False
    path.write_text(text, encoding="utf-8")
    return True


def strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def name_key(name: str) -> str:
    """Normalise a player name so that 'van Gerwen, Michael' and 'Michael van Gerwen' match."""
    if not name:
        return ""
    name = name.strip()
    if "," in name:
        last, _, first = name.partition(",")
        name = f"{first.strip()} {last.strip()}"
    name = strip_accents(name).lower()
    name = re.sub(r"\(.*?\)", " ", name)
    name = re.sub(r"[^a-z ]+", " ", name)
    return re.sub(r"\s+", " ", name).strip()


def slugify(name: str) -> str:
    return name_key(name).replace(" ", "-") or "unknown"


def names_match(a: str, b: str) -> bool:
    ka, kb = name_key(a), name_key(b)
    if not ka or not kb:
        return False
    if ka == kb:
        return True
    ta, tb = ka.split(), kb.split()
    # Same surname and one first name is short for the other ("Rob Cross" / "Robert Cross").
    if ta[-1] == tb[-1] and (ta[0].startswith(tb[0]) or tb[0].startswith(ta[0])):
        return True
    # Middle names: every word of the shorter name is in the longer one.
    short, long_ = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    return len(short) >= 2 and set(short) <= set(long_) and short[-1] == long_[-1]
