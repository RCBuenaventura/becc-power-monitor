"""Build the static dashboard (GitHub Pages): one page per market + interconnections.

Interactive charts use Plotly from a CDN; every page also links CSV downloads so analysts can
rebuild any chart in Excel. Run: python scripts/build_site.py
"""
from __future__ import annotations

import html
import json
from datetime import datetime, timezone

import pandas as pd
import plotly.graph_objects as go

from . import loaders
from .charts import OTHER, SLOTS, TECH_COLORS, TECH_ORDER, zone_color
from .config import DATA_DIR, SITE_DIR, Period, load_config, markets, tz
from .metrics import group_generation, hourly, price_kpis, spread_kpis, to_local

PLOTLY_CDN = "https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js"
LOOKBACK_DAYS = 90

CSS = """
:root{--bg:#f9f9f9;--card:#fff;--ink:#191919;--ink2:#666;--line:#e7e7e7;--accent:#1b64be}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0b;--card:#191919;--ink:#efefef;--ink2:#9c9c9c;--line:#303030;--accent:#6aabf1}}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}
header{padding:20px 16px 8px;max-width:1200px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}
.sub{color:var(--ink2);font-size:13px}nav{display:flex;gap:8px;flex-wrap:wrap;padding:8px 16px;max-width:1200px;margin:0 auto}
nav a{padding:6px 12px;border:1px solid var(--line);border-radius:999px;color:var(--ink);text-decoration:none;font-size:13px;background:var(--card)}
nav a.on{background:var(--accent);color:#fff;border-color:var(--accent)}
main{max-width:1200px;margin:0 auto;padding:8px 16px 40px;display:grid;gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;overflow-x:auto}
.card h2{font-size:15px;margin:0 0 8px}.note{color:var(--ink2);font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.kpi{border:1px solid var(--line);border-radius:10px;padding:10px}.kpi .v{font-size:22px;font-weight:600}
.kpi .l{font-size:12px;color:var(--ink2)}table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}
th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:right}th:first-child,td:first-child{text-align:left}
th{color:var(--ink2);font-weight:500}.bad{color:#dc3c3d}.ok{color:#0aac23}a{color:var(--accent)}
"""


def _fig_html(fig: go.Figure, div_id: str) -> str:
    fig.update_layout(
        template="plotly_white", height=360, margin=dict(l=50, r=20, t=30, b=40),
        font=dict(family="system-ui, -apple-system, Segoe UI, sans-serif", size=12),
        legend=dict(orientation="h", y=-0.18), hovermode="x unified",
        paper_bgcolor="rgba(0,0,0,0)", plot_bgcolor="rgba(0,0,0,0)",
    )
    return fig.to_html(full_html=False, include_plotlyjs=False, div_id=div_id, config={"displaylogo": False})


def _page(title: str, active: str, body: str, updated: str) -> str:
    links = [("index", "Overview"), *[(k, m["name"]) for k, m in markets().items()], ("interconnections", "Interconnections")]
    nav = "".join(f'<a class="{"on" if k == active else ""}" href="{k}.html">{html.escape(n)}</a>' for k, n in links)
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{html.escape(title)}</title>
<script src="{PLOTLY_CDN}"></script><style>{CSS}</style></head><body>
<header><h1>{html.escape(title)}</h1><div class="sub">BECC Power Markets · data updated {updated} · times in CET</div></header>
<nav>{nav}</nav><main>{body}</main></body></html>"""


def _kpi(label: str, value: str) -> str:
    return f'<div class="kpi"><div class="v">{value}</div><div class="l">{html.escape(label)}</div></div>'


def _fmt(x, nd=1, suffix=""):
    return "n/a" if x is None or pd.isna(x) else f"{x:,.{nd}f}{suffix}"


def _daily_prices_fig(prices: dict[str, pd.Series]) -> go.Figure:
    fig = go.Figure()
    for i, (z, s) in enumerate(prices.items()):
        d = to_local(hourly(s)).resample("D").mean()
        fig.add_trace(go.Scatter(x=d.index.tz_localize(None), y=d.values.round(2), name=z, mode="lines",
                                 line=dict(width=2, color=zone_color(z, i))))
    fig.update_yaxes(title="EUR/MWh (daily baseload)")
    return fig


def _hourly_prices_fig(prices: dict[str, pd.Series], days: int = 14) -> go.Figure:
    fig = go.Figure()
    for i, (z, s) in enumerate(prices.items()):
        h = to_local(hourly(s))
        h = h[h.index >= h.index.max() - pd.Timedelta(days=days)]
        fig.add_trace(go.Scatter(x=h.index.tz_localize(None), y=h.values.round(2), name=z, mode="lines",
                                 line=dict(width=1.5, color=zone_color(z, i))))
    fig.update_yaxes(title="EUR/MWh (hourly)")
    return fig


def _generation_fig(gen: pd.DataFrame) -> go.Figure:
    g = to_local(group_generation(gen))
    dt = (g.index[1] - g.index[0]) / pd.Timedelta(hours=1) if len(g) > 1 else 24
    daily = (g * dt).resample("D").sum() / 1e3
    fig = go.Figure()
    for c in [c for c in TECH_ORDER if c in daily]:
        fig.add_trace(go.Bar(x=daily.index.tz_localize(None), y=daily[c].round(1), name=c,
                             marker=dict(color=TECH_COLORS.get(c, OTHER), line=dict(color="white", width=0.5))))
    fig.update_layout(barmode="stack", bargap=0.1)
    fig.update_yaxes(title="GWh per day")
    return fig


def _demand_fig(load: pd.Series) -> go.Figure:
    d = to_local(load)
    dt = (d.index[1] - d.index[0]) / pd.Timedelta(hours=1) if len(d) > 1 else 24
    daily = (d * dt).resample("D").sum() / 1e3
    fig = go.Figure(go.Bar(x=daily.index.tz_localize(None), y=daily.round(1), name="Demand", marker_color="#2370cd"))
    fig.update_yaxes(title="GWh per day")
    return fig


def _temp_fig(temp_all: pd.Series, start: pd.Timestamp) -> go.Figure:
    """Last LOOKBACK_DAYS vs the mean of the same calendar day in earlier stored years."""
    allt = to_local(temp_all)
    t = allt[allt.index >= start]
    hist = allt[allt.index < start - pd.Timedelta(days=300)]
    ref = hist.groupby([hist.index.month, hist.index.day]).mean()
    fig = go.Figure(go.Scatter(x=t.index.tz_localize(None), y=t.round(1), name="Pop.-weighted mean", line=dict(color="#191919", width=2)))
    fig.add_trace(go.Scatter(x=t.index.tz_localize(None), y=[ref.get((i.month, i.day)) for i in t.index],
                             name="Mean of earlier years", line=dict(color="#9c9c9c", width=1.5, dash="dash")))
    fig.update_yaxes(title="C")
    return fig


def fold_neighbours(f: pd.DataFrame, keep: int = 7) -> pd.DataFrame:
    """Keep the `keep` largest neighbours by energy; the rest become 'Other' (never cycle colours)."""
    cols = [c for c in f.columns if c.lower() != "sum"]
    if len(cols) <= keep + 1:
        return f[cols]
    top = f[cols].abs().sum().sort_values(ascending=False).index[:keep].tolist()
    out = f[top].copy()
    out["Other"] = f[[c for c in cols if c not in top]].sum(axis=1)
    return out


def _flows_fig(flows: pd.DataFrame) -> go.Figure:
    f = fold_neighbours(to_local(flows))
    cols = list(f.columns)
    dt = (f.index[1] - f.index[0]) / pd.Timedelta(hours=1) if len(f) > 1 else 24
    daily = (f[cols] * dt).resample("D").sum() / 1e3
    fig = go.Figure()
    for i, c in enumerate(cols):
        color = OTHER if c == "Other" else SLOTS[i]
        fig.add_trace(go.Bar(x=daily.index.tz_localize(None), y=daily[c].round(1), name=c, marker_color=color))
    fig.update_layout(barmode="relative")
    fig.update_yaxes(title="GWh/day (+ = import)")
    return fig


def _price_kpi_table(prices: dict[str, pd.Series], period: Period) -> str:
    rows = []
    for z, s in prices.items():
        c, p = price_kpis(period.slice(s)), price_kpis(period.previous().slice(s))
        if not c:
            continue
        chg = (c["base"] / p["base"] - 1) * 100 if p else float("nan")
        cls = "bad" if chg > 0 else "ok"
        rows.append(f"<tr><td>{z}</td><td>{_fmt(c['base'])}</td><td>{_fmt(c['peak'])}</td><td>{_fmt(c['min'])}</td>"
                    f"<td>{_fmt(c['max'])}</td><td>{c['zero_or_neg_intervals']}</td><td class='{cls}'>{_fmt(chg, 1, '%')}</td></tr>")
    return ("<table><tr><th>Zone</th><th>Base</th><th>Peak</th><th>Min</th><th>Max</th><th>Intervals ≤0</th>"
            "<th>vs prev. period</th></tr>" + "".join(rows) + "</table>")


def _period_to_date() -> Period:
    today = pd.Timestamp.now(tz=tz()).tz_localize(None).normalize() - pd.Timedelta(days=1)
    start = today.replace(day=1) if today.day <= 15 else today.replace(day=16)
    return Period(start, today)


def build() -> list[str]:
    SITE_DIR.mkdir(parents=True, exist_ok=True)
    (SITE_DIR / "downloads").mkdir(exist_ok=True)
    status_path = DATA_DIR / "_status.json"
    status = json.loads(status_path.read_text()) if status_path.exists() else {}
    updated = status.get("updated_utc", datetime.now(timezone.utc).isoformat(timespec="minutes"))[:16].replace("T", " ") + " UTC"
    start = pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=LOOKBACK_DAYS)
    period = _period_to_date()
    written = []

    all_prices: dict[str, pd.Series] = {}
    for key, m in markets().items():
        zones = loaders.market_zones(key)
        prices = loaders.prices(zones, start)
        all_prices.update(prices)
        gen = loaders.generation(key, start)
        load = loaders.load(key, start)
        temp = loaders.temperature(key, start - pd.Timedelta(days=365 * 5))
        body = [f'<div class="card"><h2>Report period to date: {period.start:%d %b} to {period.end:%d %b %Y}</h2>'
                f'{_price_kpi_table(prices, period) if prices else "<p class=note>No price data yet.</p>"}'
                f'<p class="note">Base = mean of hourly prices; Peak = Mon-Fri 08-20 CET; intervals use native resolution (15 min since Oct 2025).</p></div>']
        if prices:
            cp = loaders.chart_subset(key, prices)
            body.append(f'<div class="card"><h2>Daily baseload, last {LOOKBACK_DAYS} days</h2>{_fig_html(_daily_prices_fig(cp), key + "-daily")}</div>')
            body.append(f'<div class="card"><h2>Hourly prices, last 14 days</h2>{_fig_html(_hourly_prices_fig(cp), key + "-hourly")}</div>')
        if not gen.empty:
            body.append(f'<div class="card"><h2>Generation by technology</h2>{_fig_html(_generation_fig(gen), key + "-gen")}</div>')
        if not load.empty:
            body.append(f'<div class="card"><h2>Demand</h2>{_fig_html(_demand_fig(load), key + "-load")}</div>')
        if not temp.empty:
            body.append(f'<div class="card"><h2>Temperature (population-weighted)</h2>{_fig_html(_temp_fig(temp, start), key + "-temp")}</div>')
        _export_csv(key, prices, gen, load, temp[temp.index >= start] if not temp.empty else temp)
        body.append(f'<div class="card"><h2>Downloads</h2><a href="downloads/{key}_daily.csv">{key}_daily.csv</a> '
                    f'<span class="note">(daily prices, generation by group, demand, temperature)</span></div>')
        (SITE_DIR / f"{key}.html").write_text(_page(f"{m['name']} power", key, "".join(body), updated), encoding="utf-8")
        written.append(f"{key}.html")

    written.append(_interconnections_page(all_prices, period, start, updated))
    written.append(_index_page(all_prices, period, status, updated))
    return written


def _interconnections_page(prices, period, start, updated) -> str:
    rows, figs = [], []
    for b in load_config().get("borders", []):
        if b["a"] in prices and b["b"] in prices:
            k = spread_kpis(period.slice(prices[b["a"]]), period.slice(prices[b["b"]]))
            if k:
                rows.append(f"<tr><td>{html.escape(b['name'])} ({b['a']}-{b['b']})</td><td>{_fmt(k['avg_spread'])}</td>"
                            f"<td>{_fmt(k['converged_share'], 0, '%')}</td><td>{_fmt(k['a_above_share'], 0, '%')}</td>"
                            f"<td>{_fmt(k['b_above_share'], 0, '%')}</td><td>{b.get('capacity_mw', '')}</td></tr>")
            ha = to_local(hourly(prices[b["a"]])).resample("D").mean()
            hb = to_local(hourly(prices[b["b"]])).resample("D").mean()
            d = (ha - hb).dropna()
            k_ = len(figs)
            figs.append(go.Scatter(x=d.index.tz_localize(None), y=d.round(2), name=f"{b['a']}-{b['b']}", mode="lines",
                                   line=dict(width=2, color=SLOTS[k_] if k_ < 4 else OTHER),
                                   visible=True if k_ < 4 else "legendonly"))
    table = ("<table><tr><th>Border</th><th>Avg spread A-B</th><th>Hours coupled</th><th>A above</th><th>B above</th>"
             "<th>Cap. MW (indic.)</th></tr>" + "".join(rows) + "</table>")
    fig = go.Figure(figs)
    fig.update_yaxes(title="Daily average spread, EUR/MWh")
    # first four borders shown; the rest are one click away in the legend
    body = [f'<div class="card"><h2>Spreads, {period.start:%d %b} to {period.end:%d %b %Y}</h2>{table}'
            '<p class="note">Coupled = |spread| below 0.01 EUR/MWh in that hour. GB uses Elexon MID converted at the ECB rate, a proxy for the GB day-ahead auction.</p></div>',
            f'<div class="card"><h2>Daily spreads, last {LOOKBACK_DAYS} days</h2>{_fig_html(fig, "spreads")}</div>']
    for c in load_config().get("flow_countries", []) + ["gb"]:
        f = loaders.flows(c, start)
        if not f.empty:
            body.append(f'<div class="card"><h2>Physical flows, {c.upper()} (+ = import)</h2>{_fig_html(_flows_fig(f), "flows-" + c)}</div>')
    (SITE_DIR / "interconnections.html").write_text(_page("Interconnections & cross-border trade", "interconnections", "".join(body), updated), encoding="utf-8")
    return "interconnections.html"


def _index_page(prices, period, status, updated) -> str:
    kpis = []
    for z in ["ES", "PT", "FR", "DE-LU", "GB", "NO2", "SE3"]:
        if z in prices:
            k = price_kpis(period.slice(prices[z]))
            if k:
                kpis.append(_kpi(f"{z} base, period to date (EUR/MWh)", _fmt(k["base"])))
    steps = status.get("steps", {})
    st_rows = "".join(
        f"<tr><td>{html.escape(n)}</td><td class='{'ok' if v.get('ok') else ('bad' if v.get('ok') is False else '')}'>"
        f"{'ok' if v.get('ok') else html.escape(v.get('error', v.get('note', '')))}</td></tr>" for n, v in steps.items())
    body = [f'<div class="card"><h2>Headline prices</h2><div class="kpis">{"".join(kpis)}</div></div>',
            f'<div class="card"><h2>All zones, {period.start:%d %b} to {period.end:%d %b}</h2>{_price_kpi_table(prices, period)}</div>',
            f'<div class="card"><h2>Data status</h2><table><tr><th>Step</th><th>Result</th></tr>{st_rows}</table>'
            '<p class="note">Sources: Energy-Charts.info (CC BY 4.0, ENTSO-E/SMARD based), REE REData, Elexon Insights, Open-Meteo (CC BY 4.0), ECB.</p></div>']
    (SITE_DIR / "index.html").write_text(_page("BECC Power Markets dashboard", "index", "".join(body), updated), encoding="utf-8")
    return "index.html"


def _export_csv(key, prices, gen, load, temp) -> None:
    parts = []
    for z, s in prices.items():
        parts.append(to_local(hourly(s)).resample("D").mean().rename(f"price_{z}"))
    if not gen.empty:
        g = to_local(group_generation(gen))
        dt = (g.index[1] - g.index[0]) / pd.Timedelta(hours=1) if len(g) > 1 else 24
        parts.append(((g * dt).resample("D").sum() / 1e3).add_prefix("gen_GWh_"))
    if not load.empty:
        l2 = to_local(load)
        dt = (l2.index[1] - l2.index[0]) / pd.Timedelta(hours=1) if len(l2) > 1 else 24
        parts.append(((l2 * dt).resample("D").sum() / 1e3).rename("demand_GWh"))
    if not temp.empty:
        parts.append(to_local(temp).resample("D").mean().rename("temp_C"))
    if parts:
        df = pd.concat(parts, axis=1)
        df.index = df.index.tz_localize(None).date
        df.round(2).to_csv(SITE_DIR / "downloads" / f"{key}_daily.csv", index_label="date")
