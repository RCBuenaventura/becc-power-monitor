# BECC Power Monitor

Data pipeline, web dashboard and report packs for the **Bayes Energy & Commodities Club, Power Markets team**.
Five desks: Great Britain, Germany, France, Nordics, Iberian Peninsula, plus a cross-border
**Interconnections** section.

**Analysts only need the website** (GitHub Pages URL shared by the Head of Power): pick a region and a
biweekly period, read the charts, and press **Download .xlsx** for the data behind them. This README is
for whoever maintains the pipeline.

What it does, without anyone touching it:

| When | What | Where |
|---|---|---|
| Every day, 13:37 UTC | Fetches prices, generation, demand, cross-border flows and temperatures; commits them to `data/` | GitHub Actions `daily.yml` |
| Every day, after the fetch | Rebuilds the web app: region and period selectors, generation mix, daily generation, interconnection map, import/export, day-ahead price vs the two previous years, weather, .xlsx export | GitHub Pages |
| 1st and 16th of each month | Builds the **report pack** for the half-month just closed: figures, `tables.xlsx` and a Word skeleton per market | Release `pack-YYYY-MM-DD_YYYY-MM-DD` |

Analysts download their pack, write Parts 0 to 5 in the Word skeleton, and open a pull request in the
reports repo (`becc-power-reports`).

## Data sources (no API key needed)

| Data | Source | Markets |
|---|---|---|
| Day-ahead prices (15-min) | Energy-Charts API (Fraunhofer ISE, ENTSO-E based) | DE-LU, FR, ES, PT, NO1-5, SE1-4, DK1-2, FI |
| Generation by technology, load | Energy-Charts `public_power` | DE, FR, ES, PT, NO, SE, DK, FI |
| Cross-border physical flows | Energy-Charts `cbpf` | all neighbours of each country |
| Spain detail: mix, demand, scheduled exchanges FR/PT/MA/AD | REE REData | ES |
| GB: generation by fuel, interconnector flows, demand, MID price | Elexon Insights (BMRS) | GB |
| Temperature, precipitation, 10 m wind (population-weighted) | Open-Meteo archive | all |
| EUR/GBP | ECB Data Portal | GB conversion |
| Forwards, TTF, EUA, coal | **manual** (`config/manual_inputs.csv`, from Bloomberg/ICE/OMIP/EEX) | all |

Optional: an ENTSO-E token (`ENTSOE_API_KEY` secret) adds day-ahead NTCs and hydro reservoir levels.
Details, endpoints and licences: [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

## Setup (once, about 15 minutes)

1. Create the repo on GitHub (club organisation, public so Pages is free) and push this folder.
2. **Settings → Pages → Source: GitHub Actions.**
3. **Settings → Actions → General → Workflow permissions: Read and write.**
4. Optional: **Settings → Secrets → Actions → `ENTSOE_API_KEY`** once the token arrives.
5. **Actions → Daily data update → Run workflow** with `start = 2024-01-01` to backfill history
   (Energy-Charts allows 2 calls/min per endpoint, so the first run takes about 1-1.5 hours; later runs a few minutes).
6. Share the Pages URL with the analysts.

## Local use

```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python scripts/update_data.py --start 2026-11-01 --end 2026-12-17   # fetch
python scripts/build_site.py                                         # site/ -> serve it: python -m http.server -d site
python scripts/build_pack.py --market iberia --start 2026-12-01 --end 2026-12-15
pytest                                                               # offline tests on a Dec-2026 snapshot
```

## Layout

```
config/markets.yaml        zones, cities for temperature, borders tracked, spread assumptions
config/manual_inputs.csv   forwards / fuels / carbon typed in weekly (with source on every row)
src/powermon/sources/      one adapter per API
src/powermon/metrics.py    the fixed benchmark metrics (see docs/METRICS.md)
src/powermon/charts.py     static report charts (one house style, colour-blind-checked palette)
src/powermon/webdata.py    daily JSON for the web app (site/data/)
web/                       the web app (index.html, app.js, style.css, geo/ map in ETRS89-LAEA km)
src/powermon/pack.py       report pack + Word skeleton (Parts 0-5)
data/                      Parquet store, data/<dataset>/<key>/<YYYY-MM>.parquet
tests/                     parser and metric tests, Dec-2026 snapshot in tests/fixtures
```

## Rules for analysts

* The metrics in `docs/METRICS.md` are fixed for the season. Propose changes to the Head of Power
  before a period starts, never mid-season (continuity between reports).
* Numbers in the report come from the pack or from a cited source. If a figure cannot be verified,
  mark it `[unverified]` rather than estimating.
* Times are CET. Peak = Mon-Fri 08:00-20:00. Since 1 Oct 2025 SDAC prices are 15-minute;
  base and peak are averages of hourly means, extremes use the 15-minute values.

Data credits: Energy-Charts.info (CC BY 4.0), Red Eléctrica de España, Elexon, Open-Meteo (CC BY 4.0), ECB.

## Where the data lives

The store (Parquet files) is on the branch **`data`**, not on `main`. Each run of the daily job
replaces that branch with a single new commit, so the repository does not grow by a copy of the
month's files every day. `scripts/data_branch.sh pull|push` moves it in and out of the workflows.
To work locally: `git clone -b data --depth 1 https://github.com/RCBuenaventura/becc-power-monitor.git _data`
and run the scripts with `POWERMON_DATA=_data`.
