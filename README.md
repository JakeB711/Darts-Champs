# PDC World Darts Championship 2026/27 dashboard

An unofficial fan dashboard for the 2026/27 PDC World Darts Championship (Alexandra Palace, 11 Dec 2026 to 3 Jan 2027). It's a static site on GitHub Pages, with data refreshed by a GitHub Actions schedule.

**Views:** Today (order of play and results), Bracket (all 128 players), Leaderboards, Players (profile, darts, walk-on, year-by-year results), Trends, and a Predictor (pick every tie to the final, share your bracket by link, and score points as results come in).

## How it works

```
Wikipedia API ──┐
                ├─> scripts/ (GitHub Actions, every 30 min during play) ─> data/*.json ─> index.html on GitHub Pages
Sportradar API ─┘
```

- `scripts/fetch_wikipedia.py` reads the tournament article (draw, results, 3-dart averages, order of play) and each player's article (infobox and performance timeline).
- `scripts/fetch_sportradar.py` reads Sportradar's Daily Summaries for 180s, 140+, 100+, checkout % and highest checkout. It keeps a log of its requests and stops at the cap in `config.json`, below the trial's 1,000 per 30 days.
- `scripts/build.py` merges whatever sources are on into `data/site.json` and `data/profiles.json`. The page reads only these two files, so visitors never call an API, and the site keeps working after the tournament and the API trial end.

## Turning sources on and off

Every source has an `enabled` flag in [`config.json`](config.json). Set `sources.sportradar.enabled` to `false` and the site runs on Wikipedia alone: the stats columns and the 180s chart are hidden automatically.

## Secrets

The Sportradar key is read only from the Actions secret `SPORTRADAR_API_KEY`. It is never written to the repo or sent to the browser. Without the secret, the Sportradar step skips itself.

## Running it by hand

- **Actions → Update data → Run workflow** fetches now. Tick *backfill* to load any past tournament days Sportradar hasn't saved yet.
- Locally: `pip install requests`, then `cd scripts && python fetch_wikipedia.py && python build.py`, then serve the repo root (for example `python -m http.server`) and open `http://localhost:8000`.
- `DARTS_DATA_DIR=/tmp/demo/data python tests/make_demo.py` builds a fake tournament for previewing the pages offline.

## After the final

The schedule stops by itself after 3 January (the scripts check the tournament dates in `config.json`). The site stays up with the final data.

## Credits

Draw, results, averages and player profiles come from [Wikipedia](https://en.wikipedia.org/), available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Match statistics come from Sportradar. This is an unofficial fan site, and it isn't affiliated with or endorsed by the PDC.
