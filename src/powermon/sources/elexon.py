"""Elexon Insights Solution (BMRS) API, https://data.elexon.co.uk/bmrs/api/v1 (no key).

Endpoints used (checked Dec 2026):
    /datasets/FUELHH?settlementDateFrom=YYYY-MM-DD&settlementDateTo=...   generation by fuel, MW,
        half-hourly. Interconnector flows come as fuel types INTFR, INTIFA2, INTELEC (France),
        INTNED (NL), INTNEM (BE), INTNSL (NO), INTVKL (DK), INTIRL/INTEW/INTGRNL (Ireland).
    /datasets/MID?from=...Z&to=...Z                    Market Index Data, GBP/MWh (APXMIDP, N2EXMIDP)
    /demand/outturn?settlementDateFrom=...&settlementDateTo=...   INDO / ITSDO demand, MW

Note: MID is a short-term traded index, not the GB day-ahead auction price. The GB day-ahead
auction (EPEX/N2EX hourly) is not available through a free API: check it on Bloomberg.
"""
from __future__ import annotations

import pandas as pd

from ..http import get_json, session

BASE = "https://data.elexon.co.uk/bmrs/api/v1"
_sess = None

INTERCONNECTORS = {
    "INTFR": "France (IFA)",
    "INTIFA2": "France (IFA2)",
    "INTELEC": "France (ElecLink)",
    "INTNED": "Netherlands (BritNed)",
    "INTNEM": "Belgium (Nemo)",
    "INTNSL": "Norway (NSL)",
    "INTVKL": "Denmark (Viking)",
    "INTIRL": "Ireland (Moyle)",
    "INTEW": "Ireland (EWIC)",
    "INTGRNL": "Ireland (Greenlink)",
}


def _get(path: str, params: dict) -> dict:
    global _sess
    _sess = _sess or session()
    return get_json(_sess, f"{BASE}/{path}", {**params, "format": "json"})


def _days(start: str, end: str, step: int = 7):
    cur, stop = pd.Timestamp(start), pd.Timestamp(end)
    while cur <= stop:
        e = min(cur + pd.Timedelta(days=step - 1), stop)
        yield cur, e
        cur = e + pd.Timedelta(days=1)


def parse_fuelhh(rows: list[dict]) -> pd.DataFrame:
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    df["startTime"] = pd.to_datetime(df["startTime"], utc=True)
    wide = df.pivot_table(index="startTime", columns="fuelType", values="generation", aggfunc="last")
    wide.index.name = None
    return wide.sort_index()


def parse_mid(rows: list[dict], provider: str = "APXMIDP") -> pd.DataFrame:
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    df = df[df["dataProvider"] == provider]
    df["startTime"] = pd.to_datetime(df["startTime"], utc=True)
    out = df.groupby("startTime")["price"].last().to_frame("price_gbp")
    out.index.name = None
    return out.sort_index()


def parse_demand(rows: list[dict]) -> pd.DataFrame:
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    df["startTime"] = pd.to_datetime(df["startTime"], utc=True)
    out = df.groupby("startTime")[["initialDemandOutturn", "initialTransmissionSystemDemandOutturn"]].last()
    out.columns = ["INDO", "ITSDO"]
    out.index.name = None
    return out.sort_index()


def fuelhh(start: str, end: str) -> pd.DataFrame:
    frames = [
        parse_fuelhh(_get("datasets/FUELHH", {"settlementDateFrom": f"{s:%Y-%m-%d}", "settlementDateTo": f"{e:%Y-%m-%d}"})["data"])
        for s, e in _days(start, end)
    ]
    frames = [f for f in frames if not f.empty]
    return pd.concat(frames).sort_index() if frames else pd.DataFrame()


def mid(start: str, end: str) -> pd.DataFrame:
    frames = []
    for s, e in _days(start, end):
        j = _get("datasets/MID", {"from": f"{s:%Y-%m-%d}T00:00Z", "to": f"{e + pd.Timedelta(days=1):%Y-%m-%d}T00:00Z"})
        frames.append(parse_mid(j["data"]))
    frames = [f for f in frames if not f.empty]
    return pd.concat(frames).sort_index() if frames else pd.DataFrame()


def demand(start: str, end: str) -> pd.DataFrame:
    frames = [
        parse_demand(_get("demand/outturn", {"settlementDateFrom": f"{s:%Y-%m-%d}", "settlementDateTo": f"{e:%Y-%m-%d}"})["data"])
        for s, e in _days(start, end)
    ]
    frames = [f for f in frames if not f.empty]
    return pd.concat(frames).sort_index() if frames else pd.DataFrame()
