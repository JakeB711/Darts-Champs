"""Checks a data run for problems, for the failure alerts in update-data.yml.

Reads each step's outcome (passed in as STEP_<NAME>=success|failure|skipped), the request
counts the fetchers keep, and how old the site data is. Prints a Markdown report, adds it to
the run summary, and writes problems=true|false and the report path to $GITHUB_OUTPUT so the
workflow can open, update or close the alert issue.
"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WARN_SHARE = 0.8  # warn when a request budget is 80% used
STALE_HOURS = 3   # during play, site data older than this is a problem

STEPS = {
    "WIKIPEDIA": "Wikipedia (draw and results)",
    "SPORTRADAR": "Sportradar (match stats)",
    "ODDS": "OddsPapi (bookmaker prices)",
    "HISTORY": "Past results for the model",
    "RANKINGS": "Order of Merit",
    "BUILD": "Build site data",
}


def read(path: Path) -> dict:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def used_30_days(meta: dict, now: dt.datetime) -> int:
    since = now - dt.timedelta(days=30)
    n = 0
    for ts in meta.get("requests") or []:
        try:
            if dt.datetime.fromisoformat(ts.replace("Z", "+00:00")) >= since:
                n += 1
        except ValueError:
            pass
    return n


def main() -> int:
    now = dt.datetime.now(dt.timezone.utc)
    config = read(ROOT / "config.json")
    sources = config.get("sources", {})
    problems: list[str] = []
    lines: list[str] = []

    for key, label in STEPS.items():
        outcome = os.environ.get(f"STEP_{key}", "")
        if outcome == "failure":
            problems.append(f"**{label}** failed in this run.")
        lines.append(f"| {label} | {outcome or 'not run'} |")

    budgets = [("Sportradar", "sportradar", DATA / "sportradar" / "meta.json"),
               ("OddsPapi", "odds", DATA / "odds" / "meta.json")]
    for label, key, path in budgets:
        src = sources.get(key, {})
        cap = src.get("request_cap_30_days")
        if not src.get("enabled") or not cap:
            continue
        meta = read(path)
        err = meta.get("last_error") or {}
        if err.get("message"):
            problems.append(f"**{label}** last error ({err.get('at', '?')}): `{err['message']}`")
        if key == "sportradar" and meta.get("auth_failed_at"):
            problems.append(f"**Sportradar** refused the key at {meta['auth_failed_at']}. Check the trial is active "
                            "and the SPORTRADAR_API_KEY secret is right.")
        n = used_30_days(meta, now)
        lines.append(f"| {label} requests, last 30 days | {n} of {cap} |")
        if n >= cap:
            problems.append(f"**{label}** has used its whole request budget ({n} of {cap} in 30 days). "
                            "The fetcher pauses until older requests roll off.")
        elif n >= WARN_SHARE * cap:
            problems.append(f"**{label}** has used {n} of its {cap} requests in the last 30 days.")

    site = read(DATA / "site.json")
    gen = site.get("generated_at")
    if gen:
        age_h = (now - dt.datetime.fromisoformat(gen.replace("Z", "+00:00"))).total_seconds() / 3600
        lines.append(f"| Site data age | {age_h:.1f} hours |")
        uk_hour = now.hour  # UK is on UTC during the tournament
        if age_h > STALE_HOURS and 13 <= uk_hour <= 23:
            problems.append(f"The site data hasn't been rebuilt for {age_h:.0f} hours.")

    report = ["## Data update check", "", "| Check | Result |", "|---|---|", *lines, ""]
    if problems:
        report += ["### Problems", "", *[f"- {p}" for p in problems], ""]
    else:
        report += ["No problems.", ""]
    run_url = os.environ.get("RUN_URL")
    if run_url:
        report += [f"[Run log]({run_url})", ""]
    text = "\n".join(report)
    print(text)

    out = ROOT / "health_report.md"
    out.write_text(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(text + "\n")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.write(f"problems={'true' if problems else 'false'}\nreport={out}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
