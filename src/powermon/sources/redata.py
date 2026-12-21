"""REE REData API, https://apidatos.ree.es (no key).

Used for Spain only, where it is more detailed than ENTSO-E: generation by technology,
demand and the scheduled ("programado") exchanges on each border (FR, PT, MA, AD).
URL pattern: /en/datos/{category}/{widget}?start_date=..T00:00&end_date=..T23:59&time_trunc=hour|day
Exchanges sign convention: negative = export from Spain, positive = import.
Long hourly requests are split into 31-day chunks.
"""
from __future__ import annotations

import pandas as pd

from ..http import get_json, session

BASE = "https://apidatos.ree.es/en/datos"
_sess = None

WIDGETS = {
    "generation": "generacion/estructura-generacion",
    "demand": "demanda/evolucion",
    "exch_FR": "intercambios/francia-frontera-programado",
    "exch_PT": "intercambios/portugal-frontera-programado",
    "exch_MA": "intercambios/marruecos-frontera-programado",
    "exch_AD": "intercambios/andorra-frontera-programado",
}


def parse(j: dict) -> pd.DataFrame:
    """Flatten REData 'included' blocks into a wide frame (one column per series)."""
    cols = {}
    for item in j.get("included", []):
        attrs = item["attributes"]
        blocks = attrs.get("content") or [item]
        for b in blocks:
            a = b["attributes"]
            name = a.get("title") or b.get("type")
            vals = a.get("values", [])
            s = pd.Series({pd.Timestamp(v["datetime"]).tz_convert("UTC"): v["value"] for v in vals}, dtype=float)
            if not s.empty:
                cols[name] = s
    if not cols:
        return pd.DataFrame()
    df = pd.DataFrame(cols)
    df.index = pd.DatetimeIndex(df.index).tz_convert("UTC")
    return df.sort_index()


def fetch(widget_key: str, start: str, end: str, time_trunc: str = "day") -> pd.DataFrame:
    global _sess
    _sess = _sess or session()
    frames = []
    for s, e in _chunks(pd.Timestamp(start), pd.Timestamp(end), 31):
        params = {
            "start_date": f"{s:%Y-%m-%d}T00:00",
            "end_date": f"{e:%Y-%m-%d}T23:59",
            "time_trunc": time_trunc,
        }
        frames.append(parse(get_json(_sess, f"{BASE}/{WIDGETS[widget_key]}", params)))
    frames = [f for f in frames if not f.empty]
    return pd.concat(frames).sort_index() if frames else pd.DataFrame()


def _chunks(start: pd.Timestamp, end: pd.Timestamp, days: int):
    cur = start
    while cur <= end:
        stop = min(cur + pd.Timedelta(days=days - 1), end)
        yield cur, stop
        cur = stop + pd.Timedelta(days=1)


def daily_to_mw(df: pd.DataFrame) -> pd.DataFrame:
    """REData daily values are MWh/day; convert to average MW so they mix with hourly data."""
    return df / 24.0
