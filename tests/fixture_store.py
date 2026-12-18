"""Load the December 2026 snapshot in tests/fixtures/ into a store (used by tests and by the
first Iberia report, so its numbers are reproducible without network access).

The snapshot was pulled on 18-Dec-2026 from REE REData, Energy-Charts and Open-Meteo; see the
"source" field in each JSON. NO2/SE3 are daily averages only (repeated hourly here).
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

FIX = Path(__file__).parent / "fixtures"
TZ = "Europe/Paris"


def _hourly(start: str, values) -> pd.DataFrame:
    idx = pd.date_range(pd.Timestamp(start.replace("T", " ") + ":00"), periods=len(values), freq="h", tz=TZ)
    return pd.DataFrame({"price": values}, index=idx.tz_convert("UTC"))


def _daily(start: str, values, col: str, scale: float = 1.0) -> pd.DataFrame:
    idx = pd.date_range(start, periods=len(values), freq="D", tz=TZ)
    return pd.DataFrame({col: [v * scale for v in values]}, index=idx.tz_convert("UTC"))


def _daily_to_hourly(daily: dict[str, float]) -> pd.DataFrame:
    rows = {}
    for d, v in daily.items():
        for h in pd.date_range(pd.Timestamp(d), periods=24, freq="h", tz=TZ):
            rows[h] = v
    s = pd.Series(rows).sort_index()
    s.index = s.index.tz_convert("UTC")
    return s.to_frame("price")


def load_into_store(store) -> None:
    sp = json.loads((FIX / "es_spot.json").read_text())
    ec = json.loads((FIX / "ec_prices.json").read_text())
    rd = json.loads((FIX / "es_redata.json").read_text())
    cb = json.loads((FIX / "ec_cbpf.json").read_text())
    tp = json.loads((FIX / "es_temp.json").read_text())

    store.write(_hourly(sp["spot_hourly_start"], sp["spot_hourly"]), "price_da", "ES")
    store.write(_daily_to_hourly(sp["spot_daily_ly"]), "price_da", "ES")
    for z in ("FR", "PT", "DE-LU"):
        o = ec["hourly"][z]
        store.write(_hourly(o["start"].replace(" ", "T"), o["v"]), "price_da", z)
    for z in ("NO2", "SE3"):
        store.write(_daily_to_hourly({d: v[0] for d, v in ec["daily"][z].items()}), "price_da", z)

    # REData: MWh/day -> average MW
    gen = pd.DataFrame(rd["gen"], index=pd.date_range(rd["gen_start"], periods=30, freq="D", tz=TZ)) / 24
    gen_ly = pd.DataFrame(rd["gen_ly"], index=pd.date_range(rd["gen_ly_start"], periods=15, freq="D", tz=TZ)) / 24
    for g in (gen, gen_ly):
        g.index = g.index.tz_convert("UTC")
        store.write(g, "redata_generation", "es")
    store.write(_daily(rd["demand"]["start"], rd["demand"]["v"], "Demand", 1 / 24), "redata_demand", "es")
    store.write(_daily(rd["demand_ly"]["start"], rd["demand_ly"]["v"], "Demand", 1 / 24), "redata_demand", "es")
    for b in ("FR", "PT", "MA", "AD"):
        store.write(_daily(rd["exch_prog_start"], rd["exch_prog"][b]["net"], "saldo", 1 / 24), "redata_exchanges", b)

    # Energy-Charts flows: GWh/day -> average MW
    for c in ("fr", "de"):
        df = pd.DataFrame(cb[c], index=pd.date_range(cb["start"], periods=30, freq="D", tz=TZ)) * 1000 / 24
        df.index = df.index.tz_convert("UTC")
        store.write(df, "flows", c)

    store.write(_daily(tp["start"], tp["y2026"], "temp_pw"), "weather", "iberia")
    for y, vals in tp["clim"].items():
        store.write(_daily(f"{y}-11-16", vals, "temp_pw"), "weather", "iberia")
