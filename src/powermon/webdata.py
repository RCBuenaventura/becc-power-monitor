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
from .config import DATA_DIR, ROOT, SITE_DIR, countries, load_config, tz
from .metrics import TECH_GROUPS, group_generation

WEB_SRC = ROOT / "web"

# Energy-Charts /cbpf partner names -> ISO codes.
CBPF_ISO = {
    "Austria": "AT", "Belgium": "BE", "Czech Republic": "CZ", "Denmark": "DK", "Estonia": "EE",
    "Finland": "FI", "France": "FR", "Germany": "DE", "Italy": "IT", "Lithuania": "LT",
    "Luxembourg": "LU", "Netherlands": "NL", "Norway": "NO", "Poland": "PL", "Portugal": "PT",
    "Russia": "RU", "Spain": "ES", "Sweden": "SE", "Switzerland": "CH", "United Kingdom": "GB",
    "Latvia": "LV", "Slovakia": "SK", "Hungary": "HU", "Slovenia": "SI", "Croatia": "HR", "Belarus": "BY",
    "Ukraine": "UA", "Ireland": "IE",
}
# Elexon interconnector names -> partner ISO (several cables per border are summed).
ELEXON_ISO = {"France": "FR", "Ireland": "IE", "Netherlands": "NL", "Belgium": "BE", "Norway": "NO", "Denmark": "DK"}

# Report desks; every country in config "countries" is also a view of its own.
DESKS = {"iberia": ("Iberia", ["ES", "PT"]), "fr": ("France", ["FR"]), "de": ("Germany", ["DE"]),
         "gb": ("Great Britain", ["GB"]), "nordics": ("Nordics", ["NO", "SE", "DK", "FI"])}


def views() -> dict:
    """europe, the desks, then one view per remaining country (key = lower-case ISO code)."""
    cs = countries()
    out = {"europe": {"name": "Europe", "kind": "all", "countries": list(cs)}}
    for k, (name, members) in DESKS.items():
        out[k] = {"name": name, "kind": "desk", "countries": [c for c in members if c in cs]}
    for cc, c in cs.items():
        if not any(v["countries"] == [cc] for v in out.values()):
            out[cc.lower()] = {"name": c["name"], "kind": "country", "countries": [cc]}
    for v in out.values():
        v["zones"] = [z for c in v["countries"] for z in cs[c]["zones"]]
    return out


def country_view(cc: str, vs: dict) -> str:
    return next(k for k, v in vs.items() if v["countries"] == [cc])


TECH_COLORS = {"Coal": "#1c1c1c", "Nuclear": "#6a4ce2", "Other renewables": "#008a17", "Solar": "#f2a600",
               "Hydro": "#257de0", "Gas": "#f47230", "Wind": "#00b894", "Other": "#9c9c9c"}
SLOTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]

SOURCES = [
    {"id": "ec", "name": "Energy-Charts", "url": "https://www.energy-charts.info"},
    {"id": "ree", "name": "Red Eléctrica (REData)", "url": "https://www.ree.es/en/datos"},
    {"id": "elexon", "name": "Elexon Insights", "url": "https://bmrs.elexon.co.uk"},
    {"id": "entsoe", "name": "ENTSO-E Transparency Platform", "url": "https://transparency.entsoe.eu"},
    {"id": "ecb", "name": "ECB Data Portal", "url": "https://data.ecb.europa.eu"},
    {"id": "om", "name": "Open-Meteo", "url": "https://open-meteo.com"},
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
    raw = store.read("generation", countries()[c].get("ec", c.lower()))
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
    d = store.read("load", countries()[c].get("ec", c.lower()))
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
def _complete(frames: list[pd.Series]) -> pd.Series:
    """A day counts when every country that reported within 3 days of it also reported that day:
    hides the ragged tail (sources lag by different days) without letting one source that is
    down for weeks blank a whole region."""
    got = pd.concat(frames, axis=1)
    expected = got.astype(float).rolling(7, center=True, min_periods=1).max().astype(bool)
    return (got | ~expected).all(axis=1) & got.any(axis=1)


def build(out_dir: Path | None = None) -> dict:
    out_dir = Path(out_dir or SITE_DIR)
    data_dir = out_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    cfg = load_config()
    cs = countries()
    vs = views()
    start = pd.Timestamp(cfg.get("history_start", "2024-01-01"))

    prices = {}
    for z in sorted({z for c in cs.values() for z in c["zones"]}):
        d = store.read("price_da", z)
        if not d.empty:
            prices[z] = _daily_mean(d["price"])
    gb_raw = store.read("price_da", "GB")
    gbp = _daily_mean(gb_raw["price_gbp"]) if not gb_raw.empty and "price_gbp" in gb_raw else None
    gen = {c: _country_generation(c) for c in cs}
    load = {c: _country_load(c) for c in cs}
    flows = _flows()
    weather = {}
    for c in cs:
        d = store.read("weather_country", c)
        if not d.empty:
            weather[c] = _daily_mean(d)

    series = [s for s in [*prices.values(), *gen.values(), *load.values(), *flows.values()] if s is not None and len(s)]
    last = max(s.dropna(how="all").index.max() for s in series) if series else start
    dates = pd.date_range(start, last, freq="D")

    def col(s):
        return s.reindex(dates) if s is not None and len(s) else pd.Series(index=dates, dtype=float)

    # country price: mean of its zones (no zonal demand data to weight them)
    cprice = {}
    for c, info in cs.items():
        zs = [col(prices[z]) for z in info["zones"] if z in prices]
        if zs:
            cprice[c] = pd.concat(zs, axis=1).mean(axis=1)

    techs = list(TECH_GROUPS)
    pop = {c: sum(w[2] for w in info.get("weather", [])) for c, info in cs.items()}
    v_gen, v_load, v_weather, v_price = {}, {}, {}, {}
    for vk, v in vs.items():
        members = v["countries"]
        frames = [gen[c].reindex(dates) for c in members if gen.get(c) is not None and not gen[c].empty]
        if frames:
            g = pd.concat(frames).groupby(level=0).sum(min_count=1).reindex(dates)
            g = _gwh(g.where(_complete([f.notna().any(axis=1) for f in frames]), axis=0))
            v_gen[vk] = {t: _round(g[t].values, 1) for t in techs if t in g and g[t].notna().any()}
        loads = [col(load[c]) for c in members if load.get(c) is not None and len(load[c])]
        if loads:
            lf = pd.concat(loads, axis=1)
            v_load[vk] = _round(_gwh(lf.sum(axis=1, min_count=1).where(_complete([lf[x].notna() for x in lf]))).values, 1)
        w = {}
        for var in ("temp_pw", "precip_mm", "wind_ms"):
            parts = [(col(weather[c][var]), pop[c]) for c in members if c in weather and var in weather[c]]
            if parts:
                num = sum(s.fillna(0) * p for s, p in parts)
                den = sum(s.notna() * p for s, p in parts)
                w[var] = _round((num / den.where(den > 0)).values, 1)
        v_weather[vk] = w
        # price shown for the view: demand-weighted over its countries; a single country with
        # several zones shows the mean of its zones; a single-zone country uses the zone itself
        if len(members) > 1:
            num = pd.Series(0.0, index=dates); den = pd.Series(0.0, index=dates)
            for c in members:
                if c not in cprice or load.get(c) is None or not len(load[c]):
                    continue
                pz, lz = cprice[c], col(load[c])
                ok = pz.notna() & lz.notna()
                num += (pz * lz).where(ok, 0.0); den += lz.where(ok, 0.0)
            v_price[vk] = _round((num / den.where(den > 0)).values, 2)
        elif len(cs[members[0]]["zones"]) > 1 and members[0] in cprice:
            v_price[vk] = _round(cprice[members[0]].values, 2)

    # zones of multi-zone countries: ENTSO-E generation (GWh/day) and load (GWh/day), when stored
    zgen, zload = {}, {}
    for c, info in cs.items():
        if len(info["zones"]) < 2:
            continue
        for z in info["zones"]:
            g = store.read("generation_entsoe", z)
            if not g.empty:
                g = _gwh(_daily_mean(g).reindex(dates))
                zgen[z] = {t: _round(g[t].values, 1) for t in techs if t in g and g[t].notna().any()}
            l = store.read("load_entsoe", z)
            if not l.empty and "Load" in l:
                zload[z] = _round(_gwh(col(_daily_mean(l["Load"]))).values, 1)
    # ENTSO-E day-ahead NTC (MW, daily mean) for the country borders where it is published
    ntc = {}
    for a, b in (("ES", "FR"), ("FR", "ES"), ("ES", "PT"), ("PT", "ES")):
        d = store.read("ntc", f"{a}-{b}")
        if not d.empty:
            ntc[f"{a}>{b}"] = _round(col(_daily_mean(d["ntc_mw"])).values, 0)

    pairs = sorted(flows)
    daily = {
        "zgen": zgen,
        "zload": zload,
        "ntc": ntc,
        "dates": [f"{d:%Y-%m-%d}" for d in dates],
        "price": {z: _round(col(s).values, 2) for z, s in prices.items()},
        "price_gbp": {"GB": _round(col(gbp).values, 2)} if gbp is not None else {},
        "cprice": {c: _round(s.values, 2) for c, s in cprice.items()},
        "price_region": v_price,
        "gen": v_gen,
        "load": v_load,
        "weather": v_weather,
        "flows": {f"{a}-{b}": _round(col(flows[(a, b)]).values, 0) for a, b in pairs},
    }

    status_path = DATA_DIR / "_status.json"
    status = json.loads(status_path.read_text()) if status_path.exists() else {}
    meta = {
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "first_date": daily["dates"][0],
        "last_date": daily["dates"][-1],
        "timezone": tz(),
        "regions": vs,
        "countries": {c: {"name": i["name"], "zones": i["zones"], "view": country_view(c, vs), "pop": pop[c],
                          "cities": [w[:2] for w in i.get("weather", [])]} for c, i in cs.items()},
        "capacity_ntc": cfg.get("interconnectors", {}),
        "no_utilisation": cfg.get("no_utilisation", []),
        "tech_colors": TECH_COLORS,
        "slots": SLOTS,
        "sources": SOURCES,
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
