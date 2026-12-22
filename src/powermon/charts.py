"""Static report charts (matplotlib, PNG at 200 dpi) with one house style.

Colors follow the entity, never its rank: a zone or technology keeps its color in every chart.
The categorical slots and their order come from a CVD-validated palette; technologies are
stacked in slot order so adjacent fills stay distinguishable for colour-blind readers.
"""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.dates as mdates  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from .config import Period  # noqa: E402
from .metrics import energy_mwh, group_generation, hourly, to_local  # noqa: E402

INK, INK2, GRID, AXIS = "#191919", "#666666", "#e7e7e7", "#c2c2c2"
SLOTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]
OTHER = "#9c9c9c"

# Fixed entity colours (zones). Changing one here changes it everywhere.
ZONE_COLORS = {
    "ES": SLOTS[0], "FR": SLOTS[1], "PT": SLOTS[2], "DE-LU": SLOTS[3],
    "NO2": SLOTS[4], "SE3": SLOTS[5], "GB": SLOTS[6], "DK1": SLOTS[7],
    "FI": SLOTS[0],  # only ever drawn with Nordic zones (NO2, SE3, DK1), never next to ES
}
# Technology stack (bottom -> top) mapped onto the validated slot order, reversed.
TECH_COLORS = {
    "Coal": "#1c1c1c", "Nuclear": SLOTS[6], "Other renewables": SLOTS[5], "Solar": SLOTS[3],
    "Hydro": SLOTS[0], "Gas": SLOTS[1], "Wind": SLOTS[2], "Other": OTHER,
}
TECH_ORDER = ["Coal", "Nuclear", "Other renewables", "Solar", "Hydro", "Gas", "Wind", "Other"]

plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 9, "axes.edgecolor": AXIS, "axes.labelcolor": INK2,
    "xtick.color": INK2, "ytick.color": INK2, "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.6,
    "axes.spines.top": False, "axes.spines.right": False, "axes.titlesize": 10, "axes.titleweight": "bold",
    "axes.titlecolor": INK, "axes.titlelocation": "left", "legend.frameon": False, "legend.fontsize": 8,
    "figure.facecolor": "white", "axes.facecolor": "white", "savefig.dpi": 200, "savefig.bbox": "tight",
})


def zone_color(z: str, i: int = 0) -> str:
    return ZONE_COLORS.get(z, SLOTS[i % len(SLOTS)])


def _finish(fig, path: Path, source: str) -> Path:
    """Write the source line under everything already drawn (ticks, labels, legends)."""
    fig.canvas.draw()
    bottom = fig.get_tightbbox(fig.canvas.get_renderer()).y0 / fig.get_figheight()
    fig.text(0.01, bottom - 0.02, f"Source: {source}", fontsize=7, color=INK2, ha="left", va="top")
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path)
    plt.close(fig)
    return path


def _date_axis(ax):
    ax.xaxis.set_major_locator(mdates.DayLocator(interval=3))
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%d %b"))


def _mark_period(ax, period: Period):
    """Shade the report period. Daily marks sit on the date itself (x = local midnight)."""
    ax.axvspan(period.start - pd.Timedelta(hours=12), period.end + pd.Timedelta(hours=12), color="#eef3fa", zorder=0, lw=0)
    ax.text(period.end + pd.Timedelta(hours=10), 1.0, "report period", transform=ax.get_xaxis_transform(),
            fontsize=7, color=INK2, va="bottom", ha="right")  # right-aligned: never collides with the title


def _end_labels(ax, ends: list) -> None:
    """Direct labels at line ends, nudged apart so they never overlap."""
    lo, hi = ax.get_ylim()
    gap = (hi - lo) * 0.06
    ends.sort(key=lambda e: e[0])
    for k in range(1, len(ends)):
        ends[k][0] = max(ends[k][0], ends[k - 1][0] + gap)
    for y, z, x in ends:
        ax.annotate(z, (x, y), xytext=(6, 0), textcoords="offset points", color=INK, fontsize=8, va="center",
                    annotation_clip=False)


# ---------- prices ----------
def price_daily(prices: dict[str, pd.Series], period: Period, path: Path, title: str,
                source: str = "Energy-Charts / OMIE / REE") -> Path:
    """Daily baseload by zone over the previous + current period."""
    window = Period(period.previous().start, period.end)
    fig, ax = plt.subplots(figsize=(7.5, 3.2))
    _mark_period(ax, period)
    ends = []
    for i, (z, s) in enumerate(prices.items()):
        d = to_local(hourly(window.slice(s))).resample("D").mean()
        d.index = d.index.tz_localize(None)
        ax.plot(d.index, d.values, color=zone_color(z, i), lw=2, label=z, marker="o", ms=3)
        ends.append([d.values[-1], z, d.index[-1]])
    ax.margins(y=0.1)
    _end_labels(ax, ends)
    ax.set_ylabel("EUR/MWh (daily baseload)")
    ax.set_title(title)
    _date_axis(ax)
    ax.legend(ncol=len(prices), loc="upper left", bbox_to_anchor=(0, -0.14))
    return _finish(fig, path, source)


def price_profile(prices: dict[str, pd.Series], period: Period, path: Path, title: str,
                  source: str = "Energy-Charts / OMIE") -> Path:
    """Average intraday shape (local hour) in the current period for each zone."""
    fig, ax = plt.subplots(figsize=(7.5, 3.0))
    for i, (z, s) in enumerate(prices.items()):
        h = to_local(hourly(period.slice(s)))
        prof = h.groupby(h.index.hour).mean()
        ax.plot(prof.index, prof.values, color=zone_color(z, i), lw=2, label=z)
    ax.set_xticks(range(0, 24, 2))
    ax.set_xlabel("Hour (CET)")
    ax.set_ylabel("EUR/MWh")
    ax.set_title(title)
    ax.legend(ncol=len(prices), loc="upper left", bbox_to_anchor=(0, -0.2))
    return _finish(fig, path, source)


def duration_curve(prices: dict[str, pd.Series], period: Period, path: Path, title: str,
                   source: str = "Energy-Charts / OMIE") -> Path:
    fig, ax = plt.subplots(figsize=(7.5, 3.0))
    for i, (z, s) in enumerate(prices.items()):
        h = hourly(period.slice(s)).dropna().sort_values(ascending=False).values
        ax.plot(np.linspace(0, 100, len(h)), h, color=zone_color(z, i), lw=2, label=z)
    ax.set_xlabel("% of hours")
    ax.set_ylabel("EUR/MWh")
    ax.set_title(title)
    ax.legend(ncol=len(prices), loc="upper right")
    return _finish(fig, path, source)


# ---------- supply / demand ----------
def generation_daily(gen: pd.DataFrame, period: Period, path: Path, title: str,
                     source: str = "REE REData / Energy-Charts") -> Path:
    """Stacked daily generation (GWh) by technology group, previous + current period."""
    window = Period(period.previous().start, period.end)
    g = to_local(window.slice(group_generation(gen)))
    dt = 24 if len(g) < 2 else (g.index[1] - g.index[0]) / pd.Timedelta(hours=1)
    daily = (g * dt).resample("D").sum() / 1e3
    daily.index = daily.index.tz_localize(None)
    cols = [c for c in TECH_ORDER if c in daily.columns and daily[c].sum() > 0]
    fig, ax = plt.subplots(figsize=(7.5, 3.4))
    _mark_period(ax, period)
    bottom = np.zeros(len(daily))
    for c in cols:
        ax.bar(daily.index, daily[c].values, bottom=bottom, width=0.8,
               color=TECH_COLORS[c], label=c, edgecolor="white", linewidth=0.6)
        bottom += daily[c].values
    ax.set_ylabel("GWh per day")
    ax.set_title(title)
    _date_axis(ax)
    handles, labels = ax.get_legend_handles_labels()
    ax.legend(handles[::-1], labels[::-1], ncol=4, loc="upper left", bbox_to_anchor=(0, -0.14))
    return _finish(fig, path, source)


def mix_shares(mix: pd.DataFrame, path: Path, title: str, source: str = "REE REData / Energy-Charts") -> Path:
    """Generation share by group: current period vs previous period vs same period last year."""
    cols = [c for c in ("share_ly", "share_prev", "share_cur") if c in mix.columns]
    labels = {"share_cur": "Current period", "share_prev": "Previous period", "share_ly": "Same period last year"}
    shades = {"share_cur": "#1b64be", "share_prev": "#84b9f3", "share_ly": "#c2c2c2"}
    order = [c for c in TECH_ORDER if c in mix.index][::-1]
    y = np.arange(len(order))
    h = 0.8 / len(cols)
    fig, ax = plt.subplots(figsize=(7.5, 3.4))
    for k, c in enumerate(cols):
        vals = mix.loc[order, c].values
        ax.barh(y + (k - (len(cols) - 1) / 2) * h, vals, height=h * 0.9, color=shades[c], label=labels[c])
    for yi, v in zip(y + (len(cols) - 1) / 2 * h, mix.loc[order, cols[-1]].values):
        ax.text(v + 0.5, yi, f"{v:.1f}%", va="center", fontsize=7, color=INK)
    ax.set_yticks(y, order)
    ax.set_xlabel("% of generation")
    ax.set_title(title)
    ax.grid(axis="y", visible=False)
    ax.legend(loc="lower right")
    return _finish(fig, path, source)


def demand_and_temperature(load_daily_gwh: pd.Series, temp: pd.Series, temp_ref: pd.Series | None,
                           period: Period, path: Path, title: str,
                           source: str = "REE REData; Open-Meteo (population-weighted)") -> Path:
    """Two stacked panels sharing the date axis (no dual y-axis)."""
    fig, (a1, a2) = plt.subplots(2, 1, figsize=(7.5, 4.2), sharex=True, gridspec_kw={"height_ratios": [3, 2]})
    for ax in (a1, a2):
        _mark_period(ax, period)
    x = load_daily_gwh.index
    a1.bar(x, load_daily_gwh.values, width=0.8, color="#2370cd")
    a1.set_ylabel("Demand, GWh/day")
    a1.set_title(title)
    a2.plot(temp.index, temp.values, color=INK, lw=2, label="This year")
    if temp_ref is not None:
        a2.plot(temp_ref.index, temp_ref.values, color=INK2, lw=1.5, ls="--",
                label="Previous 5-year mean")
    a2.set_ylabel("Temp, C")
    a2.legend(loc="upper right", ncol=2)
    _date_axis(a2)
    return _finish(fig, path, source)


# ---------- interconnections ----------
def spreads_bar(spreads: pd.DataFrame, path: Path, title: str, source: str = "Energy-Charts; Elexon") -> Path:
    """Average hourly spread per border, with % of hours coupled written next to each bar."""
    df = spreads.sort_values("avg_spread")
    fig, ax = plt.subplots(figsize=(7.5, 0.45 * len(df) + 1.2))
    colors = ["#1b64be" if v >= 0 else "#dc3c3d" for v in df["avg_spread"]]
    ax.barh(df.index, df["avg_spread"], color=colors, height=0.6)
    ax.axvline(0, color=AXIS, lw=1)
    xmax = df["avg_spread"].abs().max() or 1
    for yi, (v, conv) in enumerate(zip(df["avg_spread"], df["converged_share"])):
        # label sits on the empty side of zero so it never collides with the bar or the axis labels
        ax.text(0.03 * xmax if v < 0 else -0.03 * xmax, yi, f"{v:+.1f} EUR/MWh  |  coupled {conv:.0f}% of hours",
                va="center", ha="left" if v < 0 else "right", fontsize=7, color=INK)
    ax.set_xlim(-xmax * 1.6, xmax * 1.6)
    ax.set_xlabel("Average spread A - B, EUR/MWh")
    ax.set_title(title)
    ax.grid(axis="y", visible=False)
    return _finish(fig, path, source)


def flows_daily(flows: pd.DataFrame, period: Period, path: Path, title: str, country_label: str,
                source: str = "Energy-Charts (ENTSO-E) / REE", neighbours: list[str] | None = None) -> Path:
    """Daily net flow per neighbour (GWh, + = import into the country), stacked around zero."""
    window = Period(period.previous().start, period.end)
    f = to_local(window.slice(flows))
    if neighbours:
        f = f[neighbours]
    cols = [c for c in f.columns if c.lower() != "sum"]
    if len(cols) > 8:  # fold the smallest neighbours into Other: colours are never cycled
        top = f[cols].abs().sum().sort_values(ascending=False).index[:7].tolist()
        f = f[top].assign(Other=f[[c for c in cols if c not in top]].sum(axis=1))
        cols = list(f.columns)
    dt = (f.index[1] - f.index[0]) / pd.Timedelta(hours=1) if len(f) > 1 else 24
    daily = (f[cols] * dt).resample("D").sum() / 1e3
    daily.index = daily.index.tz_localize(None)
    fig, ax = plt.subplots(figsize=(7.5, 3.4))
    _mark_period(ax, period)
    pos = np.zeros(len(daily))
    neg = np.zeros(len(daily))
    x = daily.index
    for i, c in enumerate(cols):
        v = daily[c].values
        color = OTHER if c == "Other" else SLOTS[i]
        ax.bar(x, np.clip(v, 0, None), bottom=pos, width=0.8, color=color, label=c, edgecolor="white", linewidth=0.5)
        ax.bar(x, np.clip(v, None, 0), bottom=neg, width=0.8, color=color, edgecolor="white", linewidth=0.5)
        pos += np.clip(v, 0, None)
        neg += np.clip(v, None, 0)
    ax.axhline(0, color=AXIS, lw=1)
    ax.set_ylabel(f"GWh/day (+ = import into {country_label})")
    ax.set_title(title)
    _date_axis(ax)
    ax.legend(ncol=min(len(cols), 6), loc="upper left", bbox_to_anchor=(0, -0.14))
    return _finish(fig, path, source)


def daily_energy(df_mw: pd.DataFrame) -> pd.DataFrame:
    """MW at any resolution -> GWh per local day (step taken from the whole series)."""
    local = to_local(df_mw)
    dt = 24.0 if len(local) < 2 else (pd.Series(local.index).diff().median() / pd.Timedelta(hours=1))
    return (local * dt).resample("D").sum(min_count=1) / 1e3
