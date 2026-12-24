"""Fetch every dataset for a date range and upsert it into the store.

Each step is isolated: a failing source is logged in data/_status.json and the rest continues,
so one API outage never blocks the website or the report pack.
"""
from __future__ import annotations

import json
import logging
import traceback
from datetime import datetime, timezone

import pandas as pd

from . import store
from .config import DATA_DIR, all_bzn, countries, load_config, markets
from .sources import elexon, energy_charts, entsoe_optional, fx, redata, weather

log = logging.getLogger(__name__)

# REE revises its first daily estimates (wind, solar, cogeneration) after publishing them, so every
# run fetches at least this many days again and the revised values replace the stored ones.
REDATA_LOOKBACK_DAYS = 35


def _step(status: dict, name: str, fn):
    try:
        rows = fn()
        status[name] = {"ok": True, "rows": int(rows or 0)}
        log.info("%-32s ok (%s rows)", name, rows)
    except Exception as exc:  # noqa: BLE001
        status[name] = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        log.warning("%-32s FAILED: %s", name, exc)
        log.debug(traceback.format_exc())


def update(start: str, end: str, only: set[str] | None = None) -> dict:
    cfg = load_config()
    status: dict = {}
    want = (lambda k: only is None or k in only)

    if want("prices"):
        for bzn in all_bzn():
            _step(status, f"price_da/{bzn}", lambda b=bzn: store.write(energy_charts.price(b, start, end), "price_da", b))

    if want("generation"):
        ec = {c for m in markets().values() for c in m.get("ec_country", [])} | {c["ec"] for c in countries().values() if c.get("ec")}
        for c in sorted(ec):
            def gen(c=c):
                df = energy_charts.public_power(c, start, end)
                n = store.write(df.drop(columns=[x for x in ("Load", "Residual load") if x in df]), "generation", c)
                load_cols = [x for x in ("Load", "Residual load") if x in df]
                if load_cols:
                    n += store.write(df[load_cols], "load", c)
                return n
            _step(status, f"generation+load/{c}", gen)

    if want("flows"):
        for c in cfg.get("flow_countries", []):
            _step(status, f"flows/{c}", lambda c=c: store.write(energy_charts.cbpf(c, start, end), "flows", c))

    if want("gb") and markets().get("gb", {}).get("elexon"):
        def gb_prices():
            mid = elexon.mid(start, end)
            if mid.empty:
                return 0
            rate = fx.gbp_per_eur(start, end)
            r = rate.reindex(pd.date_range(mid.index.min().normalize().tz_localize(None),
                                           mid.index.max().normalize().tz_localize(None), freq="D")).ffill().bfill()
            daily_rate = r.reindex(mid.index.tz_localize(None).normalize()).values
            mid["price"] = mid["price_gbp"] / daily_rate
            return store.write(mid, "price_da", "GB")
        _step(status, "price_da/GB (Elexon MID)", gb_prices)
        _step(status, "generation/gb (FUELHH)", lambda: _gb_generation(start, end))
        _step(status, "load/gb", lambda: store.write(elexon.demand(start, end), "load", "gb"))

    if want("redata") and markets().get("iberia", {}).get("redata"):
        ree_start = f"{min(pd.Timestamp(start), pd.Timestamp(end) - pd.Timedelta(days=REDATA_LOOKBACK_DAYS)):%Y-%m-%d}"
        _step(status, "redata/generation_es", lambda: store.write(
            redata.daily_to_mw(redata.fetch("generation", ree_start, end)), "redata_generation", "es"))
        _step(status, "redata/demand_es", lambda: store.write(
            redata.daily_to_mw(redata.fetch("demand", ree_start, end)), "redata_demand", "es"))
        for b in ("FR", "PT", "MA", "AD"):
            _step(status, f"redata/exchanges_{b}", lambda b=b: store.write(
                redata.daily_to_mw(redata.fetch(f"exch_{b}", ree_start, end)), "redata_exchanges", b))

    if want("weather"):
        for key, m in markets().items():
            if m.get("weather"):
                _step(status, f"weather/{key}", lambda m=m, key=key: store.write(
                    weather.daily_temperature(m["weather"], start, end), "weather", key))
        for cc, c in countries().items():  # per country, for the website
            if c.get("weather"):
                _step(status, f"weather_country/{cc}", lambda c=c, cc=cc: store.write(
                    weather.daily_temperature(c["weather"], start, end), "weather_country", cc))

    if want("entsoe"):
        c = entsoe_optional.client()
        if c is not None:
            s, e = pd.Timestamp(start, tz="Europe/Brussels"), pd.Timestamp(end, tz="Europe/Brussels") + pd.Timedelta(days=1)
            _step(status, "entsoe/ntc", lambda: sum(store.write(df, "ntc", k) for k, df in entsoe_optional.ntc(c, s, e).items()))
            _step(status, "entsoe/reservoirs", lambda: sum(
                store.write(df, "reservoirs", k) for k, df in entsoe_optional.reservoirs(c, s - pd.Timedelta(days=14), e).items()))
            _step(status, "entsoe/generation_dk", lambda: store.write(
                entsoe_optional.generation(c, ["DK_1", "DK_2"], s, e), "generation_entsoe", "dk"))
            # zonal generation and load for countries with several bidding zones (website zone selector)
            for zone in [z for info in countries().values() if len(info["zones"]) > 1 for z in info["zones"]]:
                area = zone[:2] + "_" + zone[2:]  # NO1 -> NO_1
                _step(status, f"entsoe/generation_zone/{zone}", lambda area=area, zone=zone: store.write(
                    entsoe_optional.generation(c, [area], s, e), "generation_entsoe", zone))
                _step(status, f"entsoe/load_zone/{zone}", lambda area=area, zone=zone: store.write(
                    entsoe_optional.load(c, area, s, e), "load_entsoe", zone))
        else:
            status["entsoe"] = {"ok": None, "note": "skipped: no ENTSOE_API_KEY"}

    _write_status(status, start, end)
    return status


def _gb_generation(start: str, end: str) -> int:
    df = elexon.fuelhh(start, end)
    if df.empty:
        return 0
    ints = [c for c in df.columns if c.startswith("INT")]
    n = store.write(df.drop(columns=ints), "generation", "gb")
    flows = df[ints].rename(columns=elexon.INTERCONNECTORS)
    return n + store.write(flows, "flows", "gb")  # + = import into GB


def _write_status(status: dict, start: str, end: str) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path = DATA_DIR / "_status.json"
    payload = {"updated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "window": [start, end], "steps": status}
    path.write_text(json.dumps(payload, indent=2))
