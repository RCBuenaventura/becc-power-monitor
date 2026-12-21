"""Load the market configuration and resolve repository paths."""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import pandas as pd
import yaml

ROOT = Path(os.environ.get("POWERMON_ROOT", Path(__file__).resolve().parents[2]))
CONFIG_DIR = ROOT / "config"
DATA_DIR = Path(os.environ.get("POWERMON_DATA", ROOT / "data"))
SITE_DIR = ROOT / "site"
PACK_DIR = ROOT / "packs"


@lru_cache(maxsize=1)
def load_config() -> dict:
    with open(CONFIG_DIR / "markets.yaml", encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def tz() -> str:
    return load_config().get("timezone", "Europe/Paris")


def markets() -> dict:
    return load_config()["markets"]


def countries() -> dict:
    """Countries shown on the website (EPEX SPOT zones plus Iberia), keyed by ISO code."""
    return load_config().get("countries", {})


def all_bzn() -> list[str]:
    """Every bidding zone priced through Energy-Charts (GB is handled by Elexon)."""
    zones: list[str] = []
    for m in markets().values():
        zones += m.get("bzn", [])
    for c in countries().values():
        zones += [z for z in c.get("zones", []) if z != "GB"]
    return sorted(set(zones))


def manual_inputs() -> pd.DataFrame:
    """Weekly figures entered by hand (TTF, EUA, forwards) from Bloomberg/ICE/OMIP."""
    path = CONFIG_DIR / "manual_inputs.csv"
    if not path.exists():
        return pd.DataFrame(columns=["date", "series", "value", "unit", "source", "entered_by"])
    df = pd.read_csv(path, parse_dates=["date"])
    return df.sort_values("date")


@dataclass(frozen=True)
class Period:
    """A report period in local time, inclusive of both dates."""

    start: pd.Timestamp
    end: pd.Timestamp

    @classmethod
    def from_strings(cls, start: str, end: str) -> "Period":
        return cls(pd.Timestamp(start), pd.Timestamp(end))

    @property
    def label(self) -> str:
        return f"{self.start:%Y-%m-%d}_{self.end:%Y-%m-%d}"

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    def previous(self) -> "Period":
        """The period of equal length immediately before this one."""
        prev_end = self.start - pd.Timedelta(days=1)
        return Period(prev_end - pd.Timedelta(days=self.days - 1), prev_end)

    def last_year(self) -> "Period":
        return Period(self.start - pd.DateOffset(years=1), self.end - pd.DateOffset(years=1))

    def slice(self, obj):
        """Select rows of a tz-aware frame/series whose local date falls in the period."""
        local = obj.index.tz_convert(tz()) if obj.index.tz is not None else obj.index
        mask = (local.normalize().tz_localize(None) >= self.start) & (
            local.normalize().tz_localize(None) <= self.end
        )
        return obj[mask]


def biweekly_period(today: pd.Timestamp | None = None) -> Period:
    """The last complete half-month: 1-15 or 16-end of month."""
    today = (today or pd.Timestamp.now(tz=tz())).tz_localize(None).normalize()
    if today.day > 15:
        return Period(today.replace(day=1), today.replace(day=15))
    prev_month_end = today.replace(day=1) - pd.Timedelta(days=1)
    return Period(prev_month_end.replace(day=16), prev_month_end)
