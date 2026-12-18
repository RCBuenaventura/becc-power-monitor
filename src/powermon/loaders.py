"""Assemble per-market inputs from the store (what the site and the packs consume)."""
from __future__ import annotations

import pandas as pd

from . import store
from .config import markets
from .metrics import group_generation


def prices(zones: list[str], start=None, end=None) -> dict[str, pd.Series]:
    out = {}
    for z in zones:
        df = store.read("price_da", z, start, end)
        if not df.empty and "price" in df:
            out[z] = df["price"].dropna()
    return out


def market_zones(key: str) -> list[str]:
    m = markets()[key]
    return ["GB"] if m.get("elexon") else m.get("bzn", [])


def chart_subset(key: str, prices: dict) -> dict:
    """At most four zones per chart (colour legibility); markets can pin them with chart_zones."""
    pinned = markets()[key].get("chart_zones")
    keys = [z for z in (pinned or list(prices)) if z in prices][:4]
    return {z: prices[z] for z in keys}


def generation(key: str, start=None, end=None) -> pd.DataFrame:
    """Generation by source technology (MW). Spain uses REE detail when available."""
    m = markets()[key]
    if key == "iberia" and m.get("redata"):
        es = store.read("redata_generation", "es", start, end)
        if not es.empty:
            return es.drop(columns=[c for c in es.columns if c == "Total generation"])
    if m.get("elexon"):
        return store.read("generation", "gb", start, end)
    frames = [group_generation(store.read("generation", c, start, end)) for c in m.get("ec_country", [])]
    frames = [f for f in frames if not f.empty]
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, axis=1).T.groupby(level=0).sum(min_count=1).T  # sum groups across countries


def load(key: str, start=None, end=None) -> pd.Series:
    m = markets()[key]
    if key == "iberia" and m.get("redata"):
        d = store.read("redata_demand", "es", start, end)
        if not d.empty:
            return d.iloc[:, 0].rename("load")
    if m.get("elexon"):
        d = store.read("load", "gb", start, end)
        return d["INDO"].rename("load") if not d.empty else pd.Series(dtype=float)
    parts = [store.read("load", c, start, end) for c in m.get("ec_country", [])]
    parts = [p["Load"] for p in parts if not p.empty and "Load" in p]
    return pd.concat(parts, axis=1).sum(axis=1, min_count=1).rename("load") if parts else pd.Series(dtype=float)


def flows(country: str, start=None, end=None) -> pd.DataFrame:
    return store.read("flows", country, start, end)


def spain_exchanges(start=None, end=None) -> pd.DataFrame:
    """REE scheduled exchanges per border, average MW per day (+ = import into Spain)."""
    cols = {}
    for b, label in (("FR", "France"), ("PT", "Portugal"), ("MA", "Morocco"), ("AD", "Andorra")):
        d = store.read("redata_exchanges", b, start, end)
        if not d.empty:
            col = "saldo" if "saldo" in d else d.columns[-1]
            cols[label] = d[col]
    return pd.DataFrame(cols)


def temperature(key: str, start=None, end=None) -> pd.Series:
    d = store.read("weather", key, start, end)
    return d["temp_pw"] if not d.empty else pd.Series(dtype=float)
