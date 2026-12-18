"""Fetch data into the store.

Daily run (default): last 5 days, so late revisions are picked up.
    python scripts/update_data.py
Backfill one range (split into yearly chunks automatically):
    python scripts/update_data.py --start 2024-01-01 --end 2026-12-17
Only some steps:
    python scripts/update_data.py --only prices,flows
Steps: prices, generation, flows, gb, redata, weather, entsoe
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from powermon.pipeline import update  # noqa: E402


def chunks(start: pd.Timestamp, end: pd.Timestamp, days: int):
    """Long backfills go in large chunks: Energy-Charts allows 2 calls/min per endpoint, so fewer,
    bigger calls (one year of 15-min data per call) keep a 3-year backfill near one hour."""
    cur = start
    while cur <= end:
        stop = min(cur + pd.Timedelta(days=days - 1), end)
        yield cur, stop
        cur = stop + pd.Timedelta(days=1)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--start")
    ap.add_argument("--end")
    ap.add_argument("--days", type=int, default=5)
    ap.add_argument("--only")
    ap.add_argument("--chunk-days", type=int, default=366)
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO, format="%(asctime)s %(message)s")
    today = pd.Timestamp.now(tz="Europe/Paris").tz_localize(None).normalize()
    end = pd.Timestamp(a.end) if a.end else today
    start = pd.Timestamp(a.start) if a.start else end - pd.Timedelta(days=a.days)
    only = set(a.only.split(",")) if a.only else None
    failures = 0
    for s, e in chunks(start, end, a.chunk_days):
        status = update(f"{s:%Y-%m-%d}", f"{e:%Y-%m-%d}", only)
        failures += sum(1 for v in status.values() if v.get("ok") is False)
    logging.info("done, %d failed steps (see data/_status.json)", failures)
    return 0  # never fail the workflow on a single source; the site shows the status


if __name__ == "__main__":
    raise SystemExit(main())
