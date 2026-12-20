"""Open-Meteo Historical Weather API, https://archive-api.open-meteo.com (no key, CC BY 4.0).

Returns population-weighted daily values per market, using the city list in config/markets.yaml:
mean 2 m temperature (C), precipitation sum (mm) and mean 10 m wind speed (m/s). City weights are
metro population, so wind and rain describe where demand sits, not where the wind farms are. Heating degree days use a 15.5 C base (UK convention; change if needed).
The archive lags real time by a few days; the forecast endpoint fills the most recent days.
"""
from __future__ import annotations

import pandas as pd

from ..http import get_json, session

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
FORECAST = "https://api.open-meteo.com/v1/forecast"
HDD_BASE = 15.5
DAILY = {"temperature_2m_mean": "temp_pw", "precipitation_sum": "precip_mm", "wind_speed_10m_mean": "wind_ms"}
_sess = None


def _query(url: str, cities: list, start: str, end: str, extra: dict | None = None) -> list[dict]:
    global _sess
    _sess = _sess or session()
    params = {
        "latitude": ",".join(str(c[0]) for c in cities),
        "longitude": ",".join(str(c[1]) for c in cities),
        "daily": ",".join(DAILY),
        "wind_speed_unit": "ms",
        "timezone": "Europe/Paris",
        **(extra or {}),
    }
    if start:
        params.update({"start_date": start, "end_date": end})
    j = get_json(_sess, url, params)
    return j if isinstance(j, list) else [j]


def weighted(points: list[dict], cities: list) -> pd.DataFrame:
    weights = pd.Series([c[2] for c in cities], dtype=float)
    out = {}
    for var, col in DAILY.items():
        vals = pd.DataFrame({
            i: pd.Series(p["daily"].get(var, [None] * len(p["daily"]["time"])), index=pd.to_datetime(p["daily"]["time"]), dtype=float)
            for i, p in enumerate(points)
        })
        w = vals.notna().mul(weights.values, axis=1)
        out[col] = (vals.fillna(0).mul(weights.values, axis=1).sum(axis=1) / w.sum(axis=1)).where(w.sum(axis=1) > 0).round(2)
    df = pd.DataFrame(out)
    df["hdd"] = (HDD_BASE - df["temp_pw"]).clip(lower=0).round(2)
    df.index = df.index.tz_localize("Europe/Paris").tz_convert("UTC")
    return df.dropna(subset=["temp_pw"])


def daily_temperature(cities: list, start: str, end: str) -> pd.DataFrame:
    hist = weighted(_query(ARCHIVE, cities, start, end), cities)
    # Top up the last days (archive lag) from the forecast model's recent past.
    recent = weighted(_query(FORECAST, cities, None, None, {"past_days": 7, "forecast_days": 1}), cities)
    recent = recent[recent.index > (hist.index.max() if not hist.empty else recent.index.min() - pd.Timedelta(days=1))]
    return pd.concat([hist, recent]).sort_index()
