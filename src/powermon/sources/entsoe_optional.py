"""Optional ENTSO-E Transparency Platform data (needs a free API token).

Everything in the reports works without it. With a token set as the ENTSOE_API_KEY secret,
the daily job also stores:
    - day-ahead NTC per border (to compute interconnector utilisation),
    - hydro reservoir filling (weekly, Nordics/ES/PT/FR),
    - scheduled commercial exchanges for borders outside Spain,
    - generation by technology for Denmark (DK1 + DK2), which Energy-Charts does not publish reliably.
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


def _group(name: str) -> str:
    """ENTSO-E production type -> report group (see metrics.TECH_GROUPS)."""
    n = name.lower()
    for key, group in (("nuclear", "Nuclear"), ("coal", "Coal"), ("lignite", "Coal"), ("peat", "Coal"), ("solar", "Solar"),
                       ("wind", "Wind"), ("hydro", "Hydro"), ("gas", "Gas"), ("biomass", "Other renewables"),
                       ("geothermal", "Other renewables"), ("other renewable", "Other renewables"), ("marine", "Other renewables")):
        if key in n:
            return group
    return "Other"


def generation(c, areas: list[str], start: pd.Timestamp, end: pd.Timestamp) -> pd.DataFrame:
    """Actual generation per group (MW), summed over bidding zones, UTC index."""
    frames = []
    for a in areas:
        df = c.query_generation(a, start=start, end=end, psr_type=None)
        if isinstance(df.columns, pd.MultiIndex):  # (type, Actual Aggregated | Actual Consumption)
            df = df.xs("Actual Aggregated", axis=1, level=1, drop_level=True) if "Actual Aggregated" in df.columns.get_level_values(1) else df.droplevel(1, axis=1)
        df = df.T.groupby(df.columns.map(_group)).sum(min_count=1).T
        frames.append(df.tz_convert("UTC").resample("1h").mean())  # zones can report at different resolutions
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames).groupby(level=0).sum(min_count=1)


def load(c, area: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.DataFrame:
    """Actual total load (MW) of one bidding zone, hourly, UTC index."""
    df = c.query_load(area, start=start, end=end)
    df = df.to_frame() if isinstance(df, pd.Series) else df
    col = "Actual Load" if "Actual Load" in df.columns else df.columns[0]
    return df[[col]].rename(columns={col: "Load"}).tz_convert("UTC").resample("1h").mean()
