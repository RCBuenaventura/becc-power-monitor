"""Energy-Charts API (Fraunhofer ISE), https://api.energy-charts.info

No key needed. Licence: CC BY 4.0, cite "Energy-Charts.info" (and the original source shown
in the response, e.g. SMARD/ENTSO-E). Rate limit: 2 requests per minute per endpoint.

Endpoints used (checked Dec 2026):
    /price?bzn=ES&start=YYYY-MM-DD&end=YYYY-MM-DD          -> unix_seconds, price (EUR/MWh)
    /public_power?country=es&start=...&end=...              -> production_types[name, data] (MW)
    /cbpf?country=fr&start=...&end=...                      -> countries[name, data] (GW, + = import)
"""
from __future__ import annotations

import logging

import pandas as pd

from ..http import RateLimiter, get_json, session

log = logging.getLogger(__name__)
BASE = "https://api.energy-charts.info"
_limiter = RateLimiter(31.0)
_sess = None


def _get(endpoint: str, params: dict) -> dict:
    global _sess
    _sess = _sess or session()
    _limiter.wait(endpoint)
    return get_json(_sess, f"{BASE}/{endpoint}", params)


def _index(unix_seconds) -> pd.DatetimeIndex:
    return pd.to_datetime(unix_seconds, unit="s", utc=True)


def parse_price(j: dict) -> pd.DataFrame:
    return pd.DataFrame({"price": j["price"]}, index=_index(j["unix_seconds"])).dropna()


def parse_public_power(j: dict) -> pd.DataFrame:
    idx = _index(j["unix_seconds"])
    cols = {p["name"]: p["data"] for p in j["production_types"]}
    return pd.DataFrame(cols, index=idx).astype(float)


def parse_cbpf(j: dict) -> pd.DataFrame:
    idx = _index(j["unix_seconds"])
    cols = {c["name"]: c["data"] for c in j["countries"]}
    return pd.DataFrame(cols, index=idx).astype(float) * 1000.0  # GW -> MW


def price(bzn: str, start: str, end: str) -> pd.DataFrame:
    return parse_price(_get("price", {"bzn": bzn, "start": start, "end": end}))


def public_power(country: str, start: str, end: str) -> pd.DataFrame:
    return parse_public_power(_get("public_power", {"country": country, "start": start, "end": end}))


def cbpf(country: str, start: str, end: str) -> pd.DataFrame:
    return parse_cbpf(_get("cbpf", {"country": country, "start": start, "end": end}))
