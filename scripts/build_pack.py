"""Build biweekly report packs (figures, tables.xlsx, Word skeleton).

Last complete half-month, every market:
    python scripts/build_pack.py
A given period and market:
    python scripts/build_pack.py --market iberia --start 2026-12-01 --end 2026-12-15
Markets: gb, de, fr, nordics, iberia, interconnections
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from powermon.config import Period, biweekly_period, markets  # noqa: E402
from powermon.pack import build  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--market", default="all")
    ap.add_argument("--start")
    ap.add_argument("--end")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    period = Period.from_strings(a.start, a.end) if a.start else biweekly_period()
    targets = list(markets()) + ["interconnections"] if a.market == "all" else [a.market]
    for m in targets:
        try:
            out = build(m, period)
            print(f"{m}: {out}")
        except Exception as exc:  # noqa: BLE001
            print(f"{m}: FAILED {type(exc).__name__}: {exc}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
