"""Open-Meteo Historical Weather API, https://archive-api.open-meteo.com (no key, CC BY 4.0).

Returns a population-weighted daily mean 2 m temperature per market, using the city list in
config/markets.yaml. Heating degree days use a 15.5 C base (UK convention; change if needed).
The archive lags real time by a few days; the forecast endpoint fills the most recent days.
"""
from __future__ import annotations

import pandas as pd

from ..http import get_json, session

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
FORECAST = "https://api.open-meteo.com/v1/forecast"
HDD_BASE = 15.5
_sess = None


def _query(url: str, cities: list, start: str, end: str, extra: dict | None = None) -> list[dict]:
    global _sess
    _sess = _sess or session()
    params = {
        "latitude": ",".join(str(c[0]) for c in cities),
        "longitude": ",".join(str(c[1]) for c in cities),
        "daily": "temperature_2m_mean",
        "timezone": "Europe/Paris",
        **(extra or {}),
    }
    if start:
        params.update({"start_date": start, "end_date": end})
    j = get_json(_sess, url, params)
    return j if isinstance(j, list) else [j]


def weighted(points: list[dict], cities: list) -> pd.DataFrame:
    weights = pd.Series([c[2] for c in cities], dtype=float)
    temps = pd.DataFrame(
        {i: pd.Series(p["daily"]["temperature_2m_mean"], index=pd.to_datetime(p["daily"]["time"])) for i, p in enumerate(points)}
    )
    valid = temps.notna()
    w = valid.mul(weights.values, axis=1)
    tpw = (temps.fillna(0).mul(weights.values, axis=1).sum(axis=1) / w.sum(axis=1)).where(w.sum(axis=1) > 0)
    out = pd.DataFrame({"temp_pw": tpw.round(2)})
    out["hdd"] = (HDD_BASE - out["temp_pw"]).clip(lower=0).round(2)
    out.index = out.index.tz_localize("Europe/Paris").tz_convert("UTC")
    return out.dropna()


def daily_temperature(cities: list, start: str, end: str) -> pd.DataFrame:
    hist = weighted(_query(ARCHIVE, cities, start, end), cities)
    # Top up the last days (archive lag) from the forecast model's recent past.
    recent = weighted(_query(FORECAST, cities, None, None, {"past_days": 7, "forecast_days": 1}), cities)
    recent = recent[recent.index > (hist.index.max() if not hist.empty else recent.index.min() - pd.Timedelta(days=1))]
    return pd.concat([hist, recent]).sort_index()
