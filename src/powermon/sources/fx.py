"""EUR/GBP reference rate from the ECB Data Portal (no key), used to convert GB prices to EUR.

Series EXR/D.GBP.EUR.SP00.A = GBP per 1 EUR (daily, TARGET business days).
If the request fails, the latest EURGBP row in config/manual_inputs.csv is used instead.
"""
from __future__ import annotations

import io

import pandas as pd

from ..config import manual_inputs
from ..http import session

URL = "https://data-api.ecb.europa.eu/service/data/EXR/D.GBP.EUR.SP00.A"


def parse_csv(text: str) -> pd.Series:
    df = pd.read_csv(io.StringIO(text))
    s = pd.Series(df["OBS_VALUE"].values, index=pd.to_datetime(df["TIME_PERIOD"]), name="gbp_per_eur")
    return s.sort_index()


def gbp_per_eur(start: str, end: str) -> pd.Series:
    try:
        r = session().get(URL, params={"startPeriod": start, "endPeriod": end, "format": "csvdata"}, timeout=60)
        r.raise_for_status()
        return parse_csv(r.text)
    except Exception:  # noqa: BLE001 - fall back to a manual rate
        mi = manual_inputs()
        row = mi[mi["series"] == "EURGBP"].tail(1)
        rate = float(row["value"].iloc[0]) if not row.empty else 0.86
        idx = pd.date_range(start, end, freq="D")
        return pd.Series(rate, index=idx, name="gbp_per_eur")
