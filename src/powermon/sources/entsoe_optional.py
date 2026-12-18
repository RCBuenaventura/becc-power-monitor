"""Optional ENTSO-E Transparency Platform data (needs a free API token).

Everything in the reports works without it. With a token set as the ENTSOE_API_KEY secret,
the daily job also stores:
    - day-ahead NTC per border (to compute interconnector utilisation),
    - hydro reservoir filling (weekly, Nordics/ES/PT/FR),
    - scheduled commercial exchanges for borders outside Spain.
How to get a token: register at transparency.entsoe.eu, then email transparency@entsoe.eu
with subject "Restful API access" and your account email.
"""
from __future__ import annotations

import logging
import os

import pandas as pd

log = logging.getLogger(__name__)

NTC_BORDERS = [("ES", "FR"), ("FR", "ES"), ("ES", "PT"), ("PT", "ES"), ("FR", "DE_LU"), ("DE_LU", "FR"),
               ("DE_LU", "NO_2"), ("NO_2", "DE_LU"), ("DE_LU", "DK_1"), ("DK_1", "DE_LU")]
RESERVOIR_ZONES = ["NO", "SE", "FI", "ES", "PT", "FR"]


def client():
    key = os.environ.get("ENTSOE_API_KEY")
    if not key:
        return None
    try:
        from entsoe import EntsoePandasClient
    except ImportError:
        log.warning("entsoe-py not installed; skipping ENTSO-E")
        return None
    return EntsoePandasClient(api_key=key)


def ntc(c, start: pd.Timestamp, end: pd.Timestamp) -> dict[str, pd.DataFrame]:
    out = {}
    for a, b in NTC_BORDERS:
        try:
            s = c.query_net_transfer_capacity_dayahead(a, b, start=start, end=end)
            out[f"{a}-{b}"] = s.to_frame("ntc_mw").tz_convert("UTC")
        except Exception as exc:  # noqa: BLE001 - ENTSO-E returns NoMatchingDataError for many borders
            log.info("NTC %s-%s unavailable: %s", a, b, exc)
    return out


def reservoirs(c, start: pd.Timestamp, end: pd.Timestamp) -> dict[str, pd.DataFrame]:
    out = {}
    for z in RESERVOIR_ZONES:
        try:
            s = c.query_aggregate_water_reservoirs_and_hydro_storage(z, start=start, end=end)
            out[z] = s.to_frame("stored_mwh").tz_convert("UTC")
        except Exception as exc:  # noqa: BLE001
            log.info("Reservoirs %s unavailable: %s", z, exc)
    return out
