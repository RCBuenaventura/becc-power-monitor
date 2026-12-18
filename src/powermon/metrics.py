"""Benchmark metrics. These are the fixed numbers every report quotes (see docs/METRICS.md).

All functions take tz-aware frames/series in MW or EUR/MWh at any resolution and return plain
dicts or DataFrames, so the same code feeds the website, the Excel tables and the Word packs.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import Period, load_config, tz

PEAK_HOURS = (8, 20)  # 08:00-20:00 local, Mon-Fri (EEX/EPEX peak definition)

# Map source technology names to the 8 report groups (stack order bottom -> top in charts).
TECH_GROUPS = {
    "Coal": ["Coal", "Fossil hard coal", "Fossil brown coal / lignite", "Fossil coal-derived gas", "COAL"],
    "Nuclear": ["Nuclear", "NUCLEAR"],
    "Other renewables": ["Biomass", "Biofuels", "Renewable waste", "Thermal solar", "Other renewables",
                         "Geothermal", "Hydroeolian", "BIOMASS"],
    "Solar": ["Solar", "Solar photovoltaic"],
    "Hydro": ["Hydro", "Hydro Run-of-River", "Hydro water reservoir", "Hydro pumped storage", "NPSHYD", "PS"],
    "Gas": ["Combined cycle", "Fossil gas", "Gas turbine", "Cogeneration", "CCGT", "OCGT"],
    "Wind": ["Wind", "Wind onshore", "Wind offshore", "WIND"],
    "Other": ["Fossil oil", "Waste", "Non-renewable waste", "Others", "Steam turbine", "Internal combustion engine",
              "Diesel engines", "Fuel + Gas", "Battery", "OIL", "OTHER"],
}
RENEWABLE_GROUPS = {"Wind", "Solar", "Hydro", "Other renewables"}
NON_GENERATION = {"Load", "Residual load", "Renewable share of load", "Renewable share of generation",
                  "Cross border electricity trading", "Hydro pumped storage consumption", "Battery Consumption",
                  "Total generation"}


# ---------- helpers ----------
def to_local(obj):
    out = obj.copy()
    out.index = out.index.tz_convert(tz())
    return out


def step_hours(index: pd.DatetimeIndex) -> float:
    if len(index) < 2:
        return 1.0
    return float(pd.Series(index).diff().median() / pd.Timedelta(hours=1))


def energy_mwh(obj):
    """Integrate MW over time -> MWh (works for 15-min, hourly or daily-average MW)."""
    return obj.sum() * step_hours(obj.index)


def hourly(obj):
    return obj.resample("h").mean()


def pct(a: float, b: float) -> float:
    return np.nan if (b is None or b == 0 or pd.isna(b)) else (a / b - 1.0) * 100.0


# ---------- prices ----------
def price_kpis(price: pd.Series) -> dict:
    """Baseload, peak, off-peak, extremes and negative-price counts for one zone."""
    price = price.dropna()
    if price.empty:
        return {}
    h = to_local(hourly(price))
    peak = (h.index.dayofweek < 5) & (h.index.hour >= PEAK_HOURS[0]) & (h.index.hour < PEAK_HOURS[1])
    daily = h.resample("D").mean()
    return {
        "base": h.mean(),
        "peak": h[peak].mean(),
        "offpeak": h[~peak].mean(),
        "min": price.min(),
        "max": price.max(),
        "std_hourly": h.std(),
        "neg_intervals": int((price < 0).sum()),
        "zero_or_neg_intervals": int((price <= 0).sum()),
        "highest_day": daily.idxmax().strftime("%d %b"),
        "highest_day_avg": daily.max(),
        "lowest_day": daily.idxmin().strftime("%d %b"),
        "lowest_day_avg": daily.min(),
        "resolution_min": int(round(step_hours(price.index) * 60)),
    }


def price_table(prices: dict[str, pd.Series], period: Period) -> pd.DataFrame:
    """One row per zone: current period, previous period, last year and changes."""
    rows = []
    for zone, s in prices.items():
        cur = price_kpis(period.slice(s))
        prev = price_kpis(period.previous().slice(s))
        ly = price_kpis(period.last_year().slice(s))
        if not cur:
            continue
        rows.append({
            "zone": zone,
            "base": cur["base"], "peak": cur["peak"], "offpeak": cur["offpeak"],
            "min": cur["min"], "max": cur["max"],
            "base_prev": prev.get("base", np.nan),
            "chg_prev_pct": pct(cur["base"], prev.get("base", np.nan)),
            "base_ly": ly.get("base", np.nan),
            "chg_ly_pct": pct(cur["base"], ly.get("base", np.nan)),
            "neg_intervals": cur["neg_intervals"],
            "std_hourly": cur["std_hourly"],
        })
    return pd.DataFrame(rows).set_index("zone") if rows else pd.DataFrame()


def hour_profile(price: pd.Series) -> pd.Series:
    h = to_local(hourly(price.dropna()))
    return h.groupby(h.index.hour).mean()


# ---------- spreads & coupling ----------
def spread_kpis(a: pd.Series, b: pd.Series, tol: float = 0.01) -> dict:
    """Hourly spread a-b and how often the two zones were coupled (same price)."""
    df = pd.concat([hourly(a).rename("a"), hourly(b).rename("b")], axis=1).dropna()
    if df.empty:
        return {}
    d = df["a"] - df["b"]
    return {
        "avg_spread": d.mean(),
        "abs_avg_spread": d.abs().mean(),
        "converged_share": (d.abs() < tol).mean() * 100,
        "a_above_share": (d > tol).mean() * 100,
        "b_above_share": (d < -tol).mean() * 100,
        "max_spread": d.max(),
        "min_spread": d.min(),
        "hours": len(d),
    }


def spread_table(prices: dict[str, pd.Series], period: Period, borders: list[dict] | None = None) -> pd.DataFrame:
    borders = borders or load_config().get("borders", [])
    rows = []
    for b in borders:
        if b["a"] not in prices or b["b"] not in prices:
            continue
        cur = spread_kpis(period.slice(prices[b["a"]]), period.slice(prices[b["b"]]))
        prev = spread_kpis(period.previous().slice(prices[b["a"]]), period.previous().slice(prices[b["b"]]))
        if not cur:
            continue
        rows.append({"border": f"{b['a']}-{b['b']}", "name": b["name"], **cur,
                     "avg_spread_prev": prev.get("avg_spread", np.nan),
                     "converged_share_prev": prev.get("converged_share", np.nan)})
    return pd.DataFrame(rows).set_index("border") if rows else pd.DataFrame()


# ---------- generation & demand ----------
def group_generation(gen: pd.DataFrame) -> pd.DataFrame:
    """Collapse source technologies into the 8 report groups (MW)."""
    out = {}
    used = set()
    for group, names in TECH_GROUPS.items():
        cols = [c for c in gen.columns if c in names or c == group]
        used.update(cols)
        if cols:
            out[group] = gen[cols].clip(lower=0).sum(axis=1)
    leftovers = [c for c in gen.columns if c not in used and c not in NON_GENERATION and not c.startswith("INT")]
    if leftovers:
        out["Other"] = out.get("Other", 0) + gen[leftovers].clip(lower=0).sum(axis=1)
    order = [g for g in TECH_GROUPS if g in out]
    return pd.DataFrame(out)[order]


def mix_table(gen: pd.DataFrame, period: Period) -> pd.DataFrame:
    """Energy (GWh) and share (%) by group, current vs previous period vs last year."""
    g = group_generation(gen)
    res = {}
    for label, p in [("cur", period), ("prev", period.previous()), ("ly", period.last_year())]:
        part = p.slice(g)
        if part.empty:
            continue
        e = energy_mwh(part) / 1e3
        res[f"GWh_{label}"] = e
        res[f"share_{label}"] = e / e.sum() * 100
    df = pd.DataFrame(res)
    if "share_cur" in df and "share_ly" in df:
        df["share_chg_ly_pp"] = df["share_cur"] - df["share_ly"]
    return df


def renewable_share(gen: pd.DataFrame, period: Period) -> float:
    g = period.slice(group_generation(gen))
    e = energy_mwh(g)
    return float(e[[c for c in e.index if c in RENEWABLE_GROUPS]].sum() / e.sum() * 100) if e.sum() else np.nan


def avg_mw(obj, period: Period):
    part = period.slice(obj)
    return energy_mwh(part) / (period.days * 24) if not part.empty else np.nan


def demand_kpis(load: pd.Series, period: Period) -> dict:
    cur, prev, ly = (energy_mwh(p.slice(load)) / 1e3 for p in (period, period.previous(), period.last_year()))
    return {"GWh": cur, "avg_GW": cur / (period.days * 24), "chg_prev_pct": pct(cur, prev), "chg_ly_pct": pct(cur, ly)}


def residual_load(load: pd.Series, gen: pd.DataFrame) -> pd.Series:
    g = group_generation(gen)
    vres = g[[c for c in ("Wind", "Solar") if c in g]].sum(axis=1)
    return (load - vres).dropna()


# ---------- flows ----------
def flow_table(flows: pd.DataFrame, period: Period) -> pd.DataFrame:
    """Net / gross energy per neighbour (GWh). Sign: + = import into the country."""
    part = period.slice(flows)
    if part.empty:
        return pd.DataFrame()
    dt = step_hours(part.index)
    rows = {}
    for col in part.columns:
        s = part[col].dropna()
        rows[col] = {
            "net_GWh": s.sum() * dt / 1e3,
            "import_GWh": s.clip(lower=0).sum() * dt / 1e3,
            "export_GWh": s.clip(upper=0).sum() * dt / 1e3,
            "import_share_pct": (s > 0).mean() * 100,
        }
    prev = period.previous().slice(flows)
    df = pd.DataFrame(rows).T
    if not prev.empty:
        df["net_GWh_prev"] = prev.sum() * step_hours(prev.index) / 1e3
    return df


# ---------- weather ----------
def temperature_kpis(temp: pd.Series, period: Period, ref_years: int = 5) -> dict:
    cur = period.slice(temp).mean()
    refs = []
    for k in range(1, ref_years + 1):
        p = Period(period.start - pd.DateOffset(years=k), period.end - pd.DateOffset(years=k))
        v = p.slice(temp).mean()
        if not pd.isna(v):
            refs.append(v)
    ref = float(np.mean(refs)) if refs else np.nan
    return {"temp_avg": cur, "temp_ref": ref, "anomaly": cur - ref if refs else np.nan, "ref_years_used": len(refs)}


def temperature_reference(temp: pd.Series, window: Period, ref_years: int = 5) -> pd.Series:
    """Mean temperature on the same calendar days over the previous `ref_years` years."""
    local = to_local(temp.dropna())
    days = pd.date_range(window.start, window.end, freq="D")
    out = {}
    for d in days:
        vals = [local[(local.index.tz_localize(None).normalize() == d - pd.DateOffset(years=k))] for k in range(1, ref_years + 1)]
        vals = [v.iloc[0] for v in vals if len(v)]
        out[d] = np.mean(vals) if vals else np.nan
    return pd.Series(out)


# ---------- fuel switching ----------
def clean_spark_spread(power: float, gas: float, eua: float) -> float:
    s = load_config()["spreads"]
    return power - gas / s["ccgt_efficiency"] - eua * s["gas_emission_factor_t_per_mwh_th"] / s["ccgt_efficiency"]


def ccgt_srmc(gas: float, eua: float) -> float:
    s = load_config()["spreads"]
    return gas / s["ccgt_efficiency"] + eua * s["gas_emission_factor_t_per_mwh_th"] / s["ccgt_efficiency"]
