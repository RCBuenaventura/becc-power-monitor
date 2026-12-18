"""Monthly Parquet store.

Layout: data/<dataset>/<key>/<YYYY-MM>.parquet, one wide frame per file with a UTC
DatetimeIndex. Examples:
    data/price_da/ES/2026-12.parquet          column: price (EUR/MWh, 15-min)
    data/generation/es/2026-12.parquet        columns: one per technology (MW)
    data/flows/fr/2026-12.parquet             columns: one per neighbour (MW, + = import)
    data/weather/iberia/2026-12.parquet       column: temp_pw (deg C, daily)
Writing merges with what is already stored, so re-running a day is safe.
"""
from __future__ import annotations

from pathlib import Path

import pandas as pd

from .config import DATA_DIR


def _path(dataset: str, key: str, month: str) -> Path:
    return DATA_DIR / dataset / key / f"{month}.parquet"


def write(df: pd.DataFrame, dataset: str, key: str) -> int:
    """Upsert rows into the monthly files. Returns rows written."""
    if df is None or df.empty:
        return 0
    if df.index.tz is None:
        raise ValueError("store.write expects a tz-aware UTC index")
    df = df.sort_index()
    df.index = df.index.tz_convert("UTC")
    n = 0
    for month, part in df.groupby(df.index.strftime("%Y-%m")):
        path = _path(dataset, key, month)
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            old = pd.read_parquet(path)
            part = pd.concat([old, part])
            part = part[~part.index.duplicated(keep="last")].sort_index()
        part.to_parquet(path)
        n += len(part)
    return n


def read(dataset: str, key: str, start: pd.Timestamp | None = None, end: pd.Timestamp | None = None) -> pd.DataFrame:
    """Read a dataset/key between two (inclusive) UTC timestamps or dates."""
    folder = DATA_DIR / dataset / key
    if not folder.exists():
        return pd.DataFrame()
    files = sorted(folder.glob("*.parquet"))
    if start is not None:
        s = pd.Timestamp(start)
        files = [f for f in files if f.stem >= f"{s:%Y-%m}"]
    if end is not None:
        e = pd.Timestamp(end)
        files = [f for f in files if f.stem <= f"{e:%Y-%m}"]
    if not files:
        return pd.DataFrame()
    df = pd.concat(pd.read_parquet(f) for f in files).sort_index()
    if start is not None:
        s = pd.Timestamp(start)
        df = df[df.index >= (s if s.tzinfo else s.tz_localize("UTC")) - pd.Timedelta(days=1)]
    if end is not None:
        e = pd.Timestamp(end)
        df = df[df.index <= (e if e.tzinfo else e.tz_localize("UTC")) + pd.Timedelta(days=2)]
    return df


def keys(dataset: str) -> list[str]:
    folder = DATA_DIR / dataset
    return sorted(p.name for p in folder.iterdir() if p.is_dir()) if folder.exists() else []


def last_timestamp(dataset: str, key: str) -> pd.Timestamp | None:
    folder = DATA_DIR / dataset / key
    files = sorted(folder.glob("*.parquet")) if folder.exists() else []
    if not files:
        return None
    df = pd.read_parquet(files[-1])
    return df.index.max() if not df.empty else None
