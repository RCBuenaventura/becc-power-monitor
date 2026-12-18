"""Biweekly report pack: figures, tables and a pre-filled Word skeleton for one market.

python scripts/build_pack.py --market iberia --start 2026-12-01 --end 2026-12-15
-> packs/2026-12-01_2026-12-15/iberia/
       figures/*.png, tables.xlsx, summary.md, BECC_Power_<market>_<period>_skeleton.docx
The skeleton follows the club structure (Parts 0-5). Analysts replace the grey prompts with text.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from . import charts, loaders, metrics
from .config import PACK_DIR, Period, load_config, manual_inputs, markets

GREY = RGBColor(0x80, 0x80, 0x80)
NAVY = RGBColor(0x0F, 0x4A, 0x96)

# Fixed benchmark metrics per market (club rule: agree them before report 1, then keep them).
FIXED_METRICS = {
    "gb": {
        "supply": ["Wind output (GW avg) and load factor", "CCGT output and spark spread (NBP/TTF + UKA)",
                   "Nuclear availability (EDF GB fleet)", "Interconnector net imports by link (FUELHH INT*)"],
        "demand": ["INDO/ITSDO demand vs same period last year", "Temperature vs 5-year mean, HDD",
                   "NESO winter outlook margin notices"],
        "storage": ["GB gas storage (Rough) and NBP-TTF spread", "GB-FR, GB-NO2, GB-DK1 price spreads and link flows"],
    },
    "de": {
        "supply": ["Wind + solar output (GW), residual load", "Lignite/hard coal/gas output, clean dark vs spark spread",
                   "Dunkelflaute days (wind+solar < 10% of load)"],
        "demand": ["Load vs last year (industrial demand trend)", "Temperature vs 5-year mean"],
        "storage": ["German gas storage % (AGSI+)", "DE-FR, DE-NO2 (NordLink), DE-DK1 spreads and flows"],
    },
    "fr": {
        "supply": ["Nuclear output and availability (RTE/EDF REMIT)", "Hydro reservoir level (RTE weekly)",
                   "Wind + solar output"],
        "demand": ["Load vs last year, thermosensitivity (~2.4 GW per C in winter, RTE rule of thumb)",
                   "Temperature vs 5-year mean"],
        "storage": ["French gas storage %", "FR net export position by border (BE, DE, IT, CH, ES, GB)"],
    },
    "nordics": {
        "supply": ["Hydro balance / reservoir filling vs median (NO, SE)", "Nordic nuclear availability (SE, FI)",
                   "Wind output (SE, DK, FI)"],
        "demand": ["Nordic load vs last year", "Temperature vs 5-year mean (heating-driven demand)"],
        "storage": ["System price vs area prices (NO1-5, SE1-4, DK1-2, FI)", "Exports to DE, NL, GB, Baltics"],
    },
    "iberia": {
        "supply": ["Wind output (GW avg) vs last year", "CCGT output and share (marginal technology)",
                   "Nuclear availability (7.1 GW fleet: refuelling outages)", "Hydro output and reservoir level (MITECO weekly)",
                   "Solar output and zero/negative-price hours"],
        "demand": ["Peninsular demand (REE) vs last year, working-day adjusted", "Temperature vs 5-year mean"],
        "storage": ["ES-FR spread, coupling % and scheduled exchanges", "ES-PT spread (market splitting) and ES->PT flows",
                    "ES-MA exports", "Hydro reserves (hm3, % capacity) vs last year and 10-year mean"],
    },
}


# ---------------- docx helpers ----------------
def _shade(cell, hex_fill: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill)
    tcPr.append(shd)


def new_document(title: str, subtitle: str) -> Document:
    doc = Document()
    sec = doc.sections[0]
    sec.page_height, sec.page_width = Cm(29.7), Cm(21.0)
    for side in ("left_margin", "right_margin"):
        setattr(sec, side, Cm(2.0))
    sec.top_margin, sec.bottom_margin = Cm(2.0), Cm(2.0)
    st = doc.styles
    st["Normal"].font.name = "Calibri"
    st["Normal"].font.size = Pt(10.5)
    st["Normal"].paragraph_format.space_after = Pt(4)
    for name, size in (("Title", 20), ("Heading 1", 14), ("Heading 2", 12)):
        st[name].font.name = "Calibri"
        st[name].font.size = Pt(size)
        st[name].font.color.rgb = NAVY
        st[name].font.bold = True
        st[name].paragraph_format.keep_with_next = True
        st[name].paragraph_format.space_before = Pt(10 if name != "Title" else 0)
        st[name].paragraph_format.space_after = Pt(4)
    doc.add_paragraph(title, style="Title")
    p = doc.add_paragraph(subtitle)
    p.runs[0].font.color.rgb = GREY
    return doc


def prompt(doc: Document, text: str) -> None:
    """Grey italic instruction for the analyst; delete before publishing."""
    p = doc.add_paragraph()
    r = p.add_run(f"[Analyst: {text}]")
    r.italic = True
    r.font.color.rgb = GREY


def para(doc: Document, text: str, bold_lead: str | None = None) -> None:
    p = doc.add_paragraph()
    if bold_lead:
        p.add_run(bold_lead).bold = True
    p.add_run(text)


def bullet(doc: Document, text: str) -> None:
    doc.add_paragraph(text, style="List Bullet")


def table(doc: Document, df: pd.DataFrame, caption: str, fmt: dict | None = None, widths_cm: list[float] | None = None) -> None:
    fmt = fmt or {}
    cap = doc.add_paragraph()
    cap.add_run(caption).bold = True
    cap.paragraph_format.keep_with_next = True
    t = doc.add_table(rows=1, cols=len(df.columns) + 1)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr = t.rows[0].cells
    hdr[0].text = df.index.name or ""
    for j, c in enumerate(df.columns, start=1):
        hdr[j].text = str(c)
    for cell in hdr:
        _shade(cell, "E8EEF7")
        for r in cell.paragraphs[0].runs:
            r.bold = True
            r.font.size = Pt(9)
    for idx, row in df.iterrows():
        cells = t.add_row().cells
        cells[0].text = str(idx)
        for j, c in enumerate(df.columns, start=1):
            v = row[c]
            f = fmt.get(c, "{:,.1f}")
            is_num = isinstance(v, (int, float, np.number))
            cells[j].text = "n/a" if (isinstance(v, float) and np.isnan(v)) else (f.format(v) if is_num else str(v))
            cells[j].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT if is_num else WD_ALIGN_PARAGRAPH.LEFT
    for row in t.rows:
        for k, cell in enumerate(row.cells):
            for r in cell.paragraphs[0].runs:
                r.font.size = Pt(9)
            if widths_cm:
                cell.width = Cm(widths_cm[k])
    doc.add_paragraph()


def figure(doc: Document, path: Path, caption: str, width_cm: float = 16.5) -> None:
    doc.add_picture(str(path), width=Cm(width_cm))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    c = doc.add_paragraph(caption)
    c.runs[0].italic = True
    c.runs[0].font.size = Pt(9)
    c.alignment = WD_ALIGN_PARAGRAPH.CENTER


# ---------------- pack ----------------
def latest_manual(period: Period) -> pd.DataFrame:
    mi = manual_inputs()
    mi = mi[mi["date"] <= period.end + pd.Timedelta(days=3)]
    if mi.empty:
        return pd.DataFrame()
    last = mi.groupby("series").tail(1).set_index("series")
    return last[["date", "value", "unit", "source"]].assign(date=lambda d: d["date"].dt.strftime("%d %b %Y"))


def build(market: str, period: Period) -> Path:
    out = PACK_DIR / period.label / market
    figs = out / "figures"
    figs.mkdir(parents=True, exist_ok=True)
    lb_start = period.last_year().start - pd.Timedelta(days=20)
    if market == "interconnections":
        return _build_interconnections(period, out, figs, lb_start)
    m = markets()[market]
    zones = loaders.market_zones(market)
    prices = loaders.prices(zones, lb_start)
    gen = loaders.generation(market, lb_start)
    load = loaders.load(market, lb_start)
    temp = loaders.temperature(market, period.start - pd.DateOffset(years=6))

    tables: dict[str, pd.DataFrame] = {}
    doc = new_document(f"{m['name']}: Power Biweekly",
                       f"BECC Power Markets · {period.start:%d %b} to {period.end:%d %b %Y} · Analyst: {m.get('analyst', 'TBD')}")
    doc.add_heading("Part 0. Executive summary", level=1)
    prompt(doc, "Team lead: 4-6 lines. Price level and change, the one or two drivers, what to watch next period.")

    # Part 1 - Data
    doc.add_heading("Part 1. Data", level=1)
    pt = metrics.price_table(prices, period)
    if not pt.empty:
        tables["prices"] = pt
        show = pt[["base", "peak", "min", "max", "base_prev", "chg_prev_pct", "base_ly", "chg_ly_pct", "neg_intervals"]]
        show.columns = ["Base", "Peak", "Min", "Max", "Base prev.", "Chg %", "Base LY", "Chg LY %", "Neg. int."]
        table(doc, show, "Table 1. Day-ahead prices (EUR/MWh)", {"Neg. int.": "{:.0f}", "Chg %": "{:+.1f}%", "Chg LY %": "{:+.1f}%"})
        cp = loaders.chart_subset(market, prices)
        figure(doc, charts.price_daily(cp, period, figs / "fig1_prices_daily.png", "Daily baseload prices"),
               "Figure 1. Daily baseload, previous and current period")
        figure(doc, charts.price_profile(cp, period, figs / "fig2_price_profile.png", "Average hourly profile, report period"),
               "Figure 2. Intraday price shape")
    mi = latest_manual(period)
    if not mi.empty:
        table(doc, mi, "Table 2. Forwards, fuels and carbon (latest manual inputs)", {"value": "{:,.2f}"})
    prompt(doc, "Observations only. Add forward curve moves (front month, quarter, cal) from Bloomberg/OMIP/EEX and "
                "options OI if available. Explain a large move in 1-2 sentences max; analysis goes in Part 5.")

    # Part 2 - Supply
    doc.add_heading("Part 2. Supply", level=1)
    if not gen.empty:
        mix = metrics.mix_table(gen, period)
        tables["generation_mix"] = mix
        cols = [c for c in ("GWh_cur", "share_cur", "share_prev", "share_ly", "share_chg_ly_pp") if c in mix]
        names = {"GWh_cur": "GWh", "share_cur": "Share %", "share_prev": "Prev. %", "share_ly": "LY %", "share_chg_ly_pp": "Chg LY pp"}
        table(doc, mix[cols].rename(columns=names), "Table 3. Generation by technology")
        figure(doc, charts.generation_daily(gen, period, figs / "fig3_generation_daily.png", "Daily generation by technology"),
               "Figure 3. Generation mix, previous and current period")
        figure(doc, charts.mix_shares(mix, figs / "fig4_mix_shares.png", "Generation shares"), "Figure 4. Share of generation")
    prompt(doc, "Cover the fixed supply metrics: " + "; ".join(FIXED_METRICS.get(market, {}).get("supply", [])) +
           ". Add outages (REMIT), key producers and any disruption.")

    # Part 3 - Demand
    doc.add_heading("Part 3. Demand", level=1)
    if not load.empty:
        dk = metrics.demand_kpis(load, period)
        tk = metrics.temperature_kpis(temp, period) if not temp.empty else {}
        dtab = pd.DataFrame({"Value": [dk["GWh"], dk["avg_GW"], dk["chg_prev_pct"], dk["chg_ly_pct"],
                                       tk.get("temp_avg", np.nan), tk.get("anomaly", np.nan)]},
                            index=["Demand (GWh)", "Average load (GW)", "Change vs prev. (%)", "Change vs LY (%)",
                                   "Temperature (C)", "Anomaly vs 5y (C)"])
        tables["demand"] = dtab
        table(doc, dtab, "Table 4. Demand and temperature", {"Value": "{:,.2f}"})
        window = Period(period.previous().start, period.end)
        ld = charts.daily_energy(window.slice(load).to_frame())["load"]
        ld.index = ld.index.tz_localize(None)
        tt = metrics.to_local(window.slice(temp)) if not temp.empty else pd.Series(dtype=float)
        tt.index = tt.index.tz_localize(None).normalize() if not tt.empty else tt.index
        tref = metrics.temperature_reference(temp, window) if not temp.empty else None
        figure(doc, charts.demand_and_temperature(ld, tt, tref, period, figs / "fig5_demand_temp.png", "Demand and temperature"),
               "Figure 5. Daily demand and population-weighted temperature")
    prompt(doc, "Cover: " + "; ".join(FIXED_METRICS.get(market, {}).get("demand", [])) +
           ". Put figures in seasonal context (heating season, holidays, working days).")

    # Part 4 - Storage & differentials
    doc.add_heading("Part 4. Storage & differentials", level=1)
    all_prices = loaders.prices(sorted({z for b in load_config()["borders"] for z in (b["a"], b["b"])}), lb_start)
    sp = metrics.spread_table(all_prices, period, [b for b in load_config()["borders"] if b["a"] in zones or b["b"] in zones])
    if not sp.empty:
        tables["spreads"] = sp
        show = sp[["avg_spread", "avg_spread_prev", "converged_share", "a_above_share", "b_above_share"]]
        show.columns = ["Avg spread", "Prev.", "Coupled %h", "A above %h", "B above %h"]
        table(doc, show, "Table 5. Cross-border spreads (A minus B, EUR/MWh)")
        figure(doc, charts.spreads_bar(sp, figs / "fig6_spreads.png", "Average spread by border"), "Figure 6. Spreads and coupling")
    if market == "iberia" and m.get("redata"):
        ex = loaders.spain_exchanges(lb_start)
        if not ex.empty:
            ft = metrics.flow_table(ex, period)
            tables["exchanges_es_scheduled"] = ft
            table(doc, ft[["net_GWh", "net_GWh_prev", "import_share_pct"]].rename(columns={
                "net_GWh": "Net GWh", "net_GWh_prev": "Net prev.", "import_share_pct": "Days net import %"}),
                "Table 6. Spain scheduled exchanges by border (GWh, + = import into Spain)")
            figure(doc, charts.flows_daily(ex, period, figs / "fig7_exchanges_es.png", "Spain: daily scheduled exchanges",
                                           "Spain", source="REE REData (programado)"),
                   "Figure 7. Spain net exchanges by border")
    for c in m.get("ec_country", []) + (["gb"] if m.get("elexon") else []):
        fl = loaders.flows(c, lb_start)
        if fl.empty:
            continue
        ft = metrics.flow_table(fl.drop(columns=[x for x in fl.columns if x.lower() == "sum"]), period)
        tables[f"flows_{c}"] = ft
        table(doc, ft, f"Table 6{c}. Physical flows {c.upper()} (GWh, + = import)")
        figure(doc, charts.flows_daily(fl, period, figs / f"fig7_flows_{c}.png", f"Daily net flows, {c.upper()}", c.upper()),
               f"Figure 7{c}. Cross-border flows")
    prompt(doc, "Cover: " + "; ".join(FIXED_METRICS.get(market, {}).get("storage", [])) +
           ". Use spreads to infer where power is moving and why (physical trading rationale).")

    # Part 5 - Direction
    doc.add_heading("Part 5. Unopinionated direction", level=1)
    prompt(doc, "Link supply, demand and flows to price behaviour. No directional bets: describe what happens if X occurs, "
                "the alternative scenarios to the next report/month, and a historical analogue with differences.")
    sc = pd.DataFrame({"Trigger to watch": ["", "", ""], "Mechanism": ["", "", ""], "Price effect (direction, rough size)": ["", "", ""]},
                      index=pd.Index(["Scenario A", "Scenario B", "Scenario C"], name="Scenario"))
    table(doc, sc, "Table 7. Scenarios")

    doc.add_heading("Sources", level=1)
    for s in SOURCES:
        bullet(doc, s)

    stem = f"BECC_Power_{market}_{period.label}_skeleton"
    doc.save(out / f"{stem}.docx")
    with pd.ExcelWriter(out / "tables.xlsx") as xw:
        for name, df in tables.items():
            df.round(3).to_excel(xw, sheet_name=name[:31])
    _summary_md(out, market, period, tables)
    return out


SOURCES = [
    "Day-ahead prices and cross-border physical flows: Energy-Charts.info (Fraunhofer ISE), CC BY 4.0, based on ENTSO-E/SMARD.",
    "Spain generation, demand and scheduled exchanges: Red Eléctrica (REE) REData API.",
    "GB generation, interconnectors, demand and MID: Elexon Insights Solution (BMRS).",
    "Temperatures: Open-Meteo Historical Weather API (ERA5 based), CC BY 4.0, population-weighted.",
    "Forwards, fuels, carbon: manual inputs (config/manual_inputs.csv) with the source on each row.",
]


def _summary_md(out: Path, market: str, period: Period, tables: dict) -> None:
    lines = [f"# {market} pack {period.start:%d %b}–{period.end:%d %b %Y}", ""]
    for name, df in tables.items():
        lines += [f"## {name}", "", "```", df.round(2).to_string(), "```", ""]
    (out / "summary.md").write_text("\n".join(lines), encoding="utf-8")


def _build_interconnections(period: Period, out: Path, figs: Path, lb_start) -> Path:
    zones = sorted({z for b in load_config()["borders"] for z in (b["a"], b["b"])})
    prices = loaders.prices(zones, lb_start)
    doc = new_document("Interconnections & Cross-Border Trade: Power Biweekly",
                       f"BECC Power Markets · {period.start:%d %b} to {period.end:%d %b %Y}")
    tables = {}
    doc.add_heading("Part 0. Executive summary", level=1)
    prompt(doc, "Where did power flow, which borders decoupled and why, what to watch.")
    doc.add_heading("Part 1. Price map", level=1)
    pt = metrics.price_table(prices, period)
    if not pt.empty:
        tables["prices"] = pt
        show = pt[["base", "peak", "base_prev", "chg_prev_pct", "std_hourly"]]
        show.columns = ["Base", "Peak", "Base prev.", "Chg %", "Hourly std"]
        table(doc, show, "Table 1. Day-ahead baseload by zone (EUR/MWh)", {"Chg %": "{:+.1f}%"})
        main = {z: prices[z] for z in ("ES", "FR", "GB", "DE-LU") if z in prices}  # order validated for CVD
        figure(doc, charts.price_daily(main, period, figs / "fig1_prices_daily.png", "Daily baseload by zone"), "Figure 1. Daily baseload")
    doc.add_heading("Part 4. Spreads & flows", level=1)
    sp = metrics.spread_table(prices, period)
    if not sp.empty:
        tables["spreads"] = sp
        show = sp[["avg_spread", "avg_spread_prev", "converged_share", "a_above_share", "b_above_share"]]
        show.columns = ["Avg spread", "Prev.", "Coupled %h", "A above %h", "B above %h"]
        table(doc, show, "Table 2. Spreads by border (A minus B, EUR/MWh)")
        figure(doc, charts.spreads_bar(sp, figs / "fig2_spreads.png", "Average spread by border"), "Figure 2. Spreads and coupling")
    for c in load_config().get("flow_countries", []) + ["gb"]:
        fl = loaders.flows(c, lb_start)
        if fl.empty:
            continue
        tables[f"flows_{c}"] = metrics.flow_table(fl.drop(columns=[x for x in fl.columns if x.lower() == "sum"]), period)
        figure(doc, charts.flows_daily(fl, period, figs / f"fig_flows_{c}.png", f"Daily net flows, {c.upper()}", c.upper()),
               f"Flows {c.upper()}")
    doc.add_heading("Part 5. Unopinionated direction", level=1)
    prompt(doc, "Scenarios for flows/spreads to next report: weather, outages, gas, capacity changes (e.g. Bay of Biscay link).")
    doc.add_heading("Sources", level=1)
    for s in SOURCES:
        bullet(doc, s)
    doc.save(out / f"BECC_Power_interconnections_{period.label}_skeleton.docx")
    with pd.ExcelWriter(out / "tables.xlsx") as xw:
        for name, df in tables.items():
            df.round(3).to_excel(xw, sheet_name=name[:31])
    _summary_md(out, "interconnections", period, tables)
    return out
