"""Export the store as compact daily JSON for the web app (site/data/).

The web app slices any biweekly period in the browser, so this module only writes daily series
from history_start to the last day with data:

    site/data/meta.json    regions, zones, borders, colours, sources, data status
    site/data/daily.json   dates + daily series (prices, generation, load, weather, flows)

Units: prices EUR/MWh (daily base average), generation and load GWh per day, flows MW (daily
mean, + = flow from the first country of the pair to the second), temperature C, precipitation
mm/day, wind m/s.
"""
from __future__ import annotations

import json
import math
import shutil
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from . import store
from .config import DATA_DIR, ROOT, SITE_DIR, load_config, markets, tz
from .metrics import TECH_GROUPS, group_generation

WEB_SRC = ROOT / "web"

# Energy-Charts /cbpf partner names -> ISO codes.
CBPF_ISO = {
    "Austria": "AT", "Belgium": "BE", "Czech Republic": "CZ", "Denmark": "DK", "Estonia": "EE",
    "Finland": "FI", "France": "FR", "Germany": "DE", "Italy": "IT", "Lithuania": "LT",
    "Luxembourg": "LU", "Netherlands": "NL", "Norway": "NO", "Poland": "PL", "Portugal": "PT",
    "Russia": "RU", "Spain": "ES", "Sweden": "SE", "Switzerland": "CH", "United Kingdom": "GB",
}
# Elexon interconnector names -> partner ISO (several cables per border are summed).
ELEXON_ISO = {"France": "FR", "Ireland": "IE", "Netherlands": "NL", "Belgium": "BE", "Norway": "NO", "Denmark": "DK"}

REGIONS = {
    "europe": {"name": "Europe", "countries": ["ES", "PT", "FR", "DE", "GB", "NO", "SE", "DK", "FI"],
               "zones": ["DE-LU", "FR", "ES", "PT", "GB", "NO2", "SE3", "DK1", "FI"]},
    "iberia": {"name": "Iberia", "countries": ["ES", "PT"], "zones": ["ES", "PT"]},
    "fr": {"name": "France", "countries": ["FR"], "zones": ["FR"]},
    "de": {"name": "Germany", "countries": ["DE"], "zones": ["DE-LU"]},
    "gb": {"name": "Great Britain", "countries": ["GB"], "zones": ["GB"]},
    "nordics": {"name": "Nordics", "countries": ["NO", "SE", "DK", "FI"],
                "zones": ["SE3", "NO2", "DK1", "FI", "NO1", "NO3", "NO4", "NO5", "SE1", "SE2", "SE4", "DK2"]},
}
# Price zone shown on the map for each country.
COUNTRY_ZONE = {"ES": "ES", "PT": "PT", "FR": "FR", "DE": "DE-LU", "GB": "GB", "NO": "NO2", "SE": "SE3", "DK": "DK1", "FI": "FI"}
EC_COUNTRY = {"ES": "es", "PT": "pt", "FR": "fr", "DE": "de", "NO": "no", "SE": "se", "DK": "dk", "FI": "fi"}

TECH_COLORS = {"Coal": "#ec4647", "Nuclear": "#6a4ce2", "Other renewables": "#ee7fac", "Solar": "#f2a600",
               "Hydro": "#00b894", "Gas": "#f47230", "Wind": "#257de0", "Other": "#9c9c9c"}
SLOTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]

SOURCES = [
    {"name": "Energy-Charts (Fraunhofer ISE)", "url": "https://api.energy-charts.info", "licence": "CC BY 4.0",
     "used_for": "Day-ahead prices (EU zones), generation and load (EU countries), physical cross-border flows"},
    {"name": "Red Electrica REData", "url": "https://apidatos.ree.es", "licence": "REE terms of use",
     "used_for": "Spain generation by technology, demand, scheduled exchange with Morocco"},
    {"name": "Elexon Insights (BMRS)", "url": "https://data.elexon.co.uk", "licence": "Elexon BMRS licence",
     "used_for": "GB generation by fuel, demand outturn, interconnector flows, Market Index price (MID)"},
    {"name": "Open-Meteo", "url": "https://open-meteo.com", "licence": "CC BY 4.0",
     "used_for": "Population-weighted daily temperature, precipitation and 10 m wind"},
    {"name": "ECB Data Portal", "url": "https://data.ecb.europa.eu", "licence": "ECB terms of use",
     "used_for": "EUR/GBP reference rate for GB prices"},
]


# ---------- daily helpers ----------
def _daily_mean(obj):
    """Calendar-day mean in local time (CET/CEST)."""
    if obj is None or len(obj) == 0:
        return obj
    local = obj.copy()
    local.index = local.index.tz_convert(tz()).tz_localize(None)
    return local.resample("D").mean()


def _gwh(df_mw: pd.DataFrame) -> pd.DataFrame:
    """Daily mean MW -> GWh/day (24 h; DST days are off by about 4%, accepted for charts)."""
    return df_mw * 24 / 1000


def _country_generation(c: str) -> pd.DataFrame:
    """Grouped generation, daily mean MW."""
    if c == "GB":
        return _daily_mean(group_generation(store.read("generation", "gb")))
    ree = pd.DataFrame()
    if c == "ES":  # REE first, Energy-Charts for any day REE is missing
        es = store.read("redata_generation", "es")
        if not es.empty:
            ree = _daily_mean(group_generation(es.drop(columns=[x for x in es.columns if x == "Total generation"])))
    raw = store.read("generation", EC_COUNTRY[c])
    out = _daily_mean(group_generation(raw)) if not raw.empty else pd.DataFrame()
    if c == "DK":  # Energy-Charts has gaps for Denmark; ENTSO-E (when the API key is set) fills them
        alt = store.read("generation_entsoe", "dk")
        if not alt.empty:
            alt = _daily_mean(alt)
            out = alt if out.empty else out.combine_first(alt)
    if not ree.empty:
        out = ree if out.empty else ree.combine_first(out)
    return out


def _country_load(c: str) -> pd.Series:
    if c == "GB":
        d = store.read("load", "gb")
        return _daily_mean(d["INDO"]) if not d.empty else pd.Series(dtype=float)
    d = store.read("load", EC_COUNTRY[c])
    out = _daily_mean(d["Load"]) if not d.empty and "Load" in d else pd.Series(dtype=float)
    if c == "ES":  # REE demand first, Energy-Charts load for missing days
        r = store.read("redata_demand", "es")
        if not r.empty:
            r = _daily_mean(r.iloc[:, 0])
            out = r if out.empty else r.combine_first(out)
    return out


def _flows() -> dict[tuple[str, str], pd.Series]:
    """Daily mean flow per country pair, oriented a -> b (MW). GB pairs come from Elexon."""
    out: dict[tuple[str, str], pd.Series] = {}
    gb = store.read("flows", "gb")
    if not gb.empty:
        for name, iso in ELEXON_ISO.items():
            cols = [c for c in gb.columns if c.startswith(name)]
            if cols:
                out[("GB", iso)] = -_daily_mean(gb[cols].sum(axis=1, min_count=1))  # + import into GB -> GB->X
    for c in load_config().get("flow_countries", []):
        iso_c = c.upper()
        df = store.read("flows", c)
        if df.empty:
            continue
        for col in df.columns:
            p = CBPF_ISO.get(col)
            if not p or (iso_c, p) in out or (p, iso_c) in out:
                continue
            out[(iso_c, p)] = -_daily_mean(df[col])  # cbpf: + = import into c, so c->p is the negative
    # Spain-Morocco from REE scheduled exchanges (+ = import into Spain).
    ma = store.read("redata_exchanges", "MA")
    if not ma.empty:
        col = "saldo" if "saldo" in ma else ma.columns[-1]
        out[("ES", "MA")] = -_daily_mean(ma[col])
    return out


def _round(values, nd: int):
    return [None if (v is None or (isinstance(v, float) and math.isnan(v))) else round(float(v), nd) for v in values]


# ---------- build ----------
def build(out_dir: Path | None = None) -> dict:
    out_dir = Path(out_dir or SITE_DIR)
    data_dir = out_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    cfg = load_config()
    start = pd.Timestamp(cfg.get("history_start", "2024-01-01"))

    prices = {}
    for z in sorted({z for r in REGIONS.values() for z in r["zones"]}):
        d = store.read("price_da", z)
        if not d.empty:
            prices[z] = _daily_mean(d["price"])
    gen = {c: _country_generation(c) for c in REGIONS["europe"]["countries"]}
    load = {c: _country_load(c) for c in REGIONS["europe"]["countries"]}
    flows = _flows()
    weather = {}
    for key in markets():
        d = store.read("weather", key)
        if not d.empty:
            weather[key] = _daily_mean(d)

    series = [s for s in [*prices.values(), *gen.values(), *load.values(), *flows.values()] if s is not None and len(s)]
    last = max(s.dropna(how="all").index.max() for s in series) if series else start
    dates = pd.date_range(start, last, freq="D")

    def col(s):
        return s.reindex(dates) if s is not None and len(s) else pd.Series(index=dates, dtype=float)

    techs = list(TECH_GROUPS)
    region_gen, region_load, region_weather = {}, {}, {}
    weather_key = {"iberia": "iberia", "fr": "fr", "de": "de", "gb": "gb", "nordics": "nordics"}
    pop = {k: sum(c[2] for c in m.get("weather", [])) for k, m in markets().items()}
    for rk, r in REGIONS.items():
        frames = [gen[c].reindex(dates) for c in r["countries"] if gen.get(c) is not None and not gen[c].empty]
        if frames:
            g = pd.concat(frames).groupby(level=0).sum(min_count=1).reindex(dates)
            # A day counts when every country that reported within 3 days of it also reported that day:
            # this hides the ragged tail (sources lag by different days) without letting one source
            # that is down for weeks blank the whole region.
            got = pd.concat([f.notna().any(axis=1) for f in frames], axis=1)
            expected = got.astype(float).rolling(7, center=True, min_periods=1).max().astype(bool)
            complete = (got | ~expected).all(axis=1) & got.any(axis=1)
            g = _gwh(g.where(complete, axis=0))
        else:
            g = pd.DataFrame(index=dates)
        region_gen[rk] = {t: _round(g[t].values, 2) for t in techs if t in g and g[t].notna().any()}
        loads = [col(load[c]) for c in r["countries"] if load.get(c) is not None and len(load[c])]
        if loads:
            lf = pd.concat(loads, axis=1)
            exp = lf.notna().astype(float).rolling(7, center=True, min_periods=1).max().astype(bool)
            ok = (lf.notna() | ~exp).all(axis=1) & lf.notna().any(axis=1)
            region_load[rk] = _round(_gwh(lf.sum(axis=1, min_count=1).where(ok)).values, 2)
        else:
            region_load[rk] = []
        keys = [weather_key[rk]] if rk in weather_key else list(weather_key.values())
        keys = [k for k in keys if k in weather]
        w = {}
        for var in ("temp_pw", "precip_mm", "wind_ms"):
            parts = [(col(weather[k][var]) if var in weather[k] else None, pop[k]) for k in keys]
            parts = [(s, p) for s, p in parts if s is not None]
            if parts:
                num = sum(s.fillna(0) * p for s, p in parts)
                den = sum(s.notna() * p for s, p in parts)
                w[var] = _round((num / den.where(den > 0)).values, 2)
        region_weather[rk] = w

    pairs = sorted(flows)
    daily = {
        "dates": [f"{d:%Y-%m-%d}" for d in dates],
        "price": {z: _round(col(s).values, 2) for z, s in prices.items()},
        "gen": region_gen,
        "load": region_load,
        "weather": region_weather,
        "flows": {f"{a}-{b}": _round(col(flows[(a, b)]).values, 0) for a, b in pairs},
    }

    status_path = DATA_DIR / "_status.json"
    status = json.loads(status_path.read_text()) if status_path.exists() else {}
    meta = {
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "first_date": daily["dates"][0],
        "last_date": daily["dates"][-1],
        "timezone": tz(),
        "regions": REGIONS,
        "country_zone": COUNTRY_ZONE,
        "tech_colors": TECH_COLORS,
        "slots": SLOTS,
        "sources": SOURCES,
        "notes": {
            "GB": "GB price is the Elexon Market Index (APX MID) converted to EUR, not the N2EX day-ahead auction.",
            "flows": "Physical flows (Energy-Charts, Elexon). Spain-Morocco is the REE scheduled exchange.",
            "weather": "Population-weighted over the market's main cities: describes demand centres, not wind or solar sites.",
        },
        "status": {"updated_utc": status.get("updated_utc"),
                   "failed": sorted(k for k, v in status.get("steps", {}).items() if v.get("ok") is False)},
    }
    (data_dir / "daily.json").write_text(json.dumps(daily, separators=(",", ":"), allow_nan=False))
    (data_dir / "meta.json").write_text(json.dumps(meta, separators=(",", ":"), indent=None))
    return {"days": len(dates), "zones": len(prices), "pairs": len(pairs),
            "bytes": (data_dir / "daily.json").stat().st_size}


def build_site(out_dir: Path | None = None) -> dict:
    """Copy the web app (web/) into site/ and write the data files next to it."""
    out_dir = Path(out_dir or SITE_DIR)
    if out_dir.exists():
        shutil.rmtree(out_dir)
    shutil.copytree(WEB_SRC, out_dir)
    return build(out_dir)
