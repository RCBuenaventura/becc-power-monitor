/* BECC Power Monitor: single-page view of one region and one biweekly period.
   Data: data/meta.json + data/daily.json (built by src/powermon/webdata.py), geo/ (map). */
"use strict";

const S = { meta: null, D: null, idx: new Map(), periods: [], region: "europe", period: null, zone: null, cur: "GBP", charts: {} };
const $ = (id) => document.getElementById(id);
const fmt = (v, nd = 1) => (v == null || !isFinite(v) ? "–" : v.toLocaleString("en-GB", { minimumFractionDigits: nd, maximumFractionDigits: nd }));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const COUNTRY_NAMES = { ES: "Spain", PT: "Portugal", FR: "France", DE: "Germany", GB: "Great Britain", NO: "Norway", SE: "Sweden",
  DK: "Denmark", FI: "Finland", IE: "Ireland", BE: "Belgium", NL: "Netherlands", LU: "Luxembourg", CH: "Switzerland", IT: "Italy",
  AT: "Austria", CZ: "Czechia", PL: "Poland", EE: "Estonia", LT: "Lithuania", RU: "Russia", MA: "Morocco", AD: "Andorra" };
const cname = (c) => (S.meta && S.meta.countries[c] ? S.meta.countries[c].name : COUNTRY_NAMES[c] || c);
const RENEW = ["Wind", "Solar", "Hydro", "Other renewables"];
const OTHER_GREY = "#9c9c9c";

/* ---------- theme tokens (read from CSS so charts follow light/dark) ---------- */
function tok() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n) => cs.getPropertyValue(n).trim();
  const dark = matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light";
  return { ink: g("--ink"), ink2: g("--ink2"), ink3: g("--ink3"), line: g("--line"), line2: g("--line2"), card: g("--card"), dark,
    red: dark ? "#d4223a" : "#c00f23", redSoft: dark ? "#6b2a33" : "#ec9aa4",
    land: dark ? "#24282c" : "#eceef0", landEdge: dark ? "#33393f" : "#ffffff" };
}
const font = "Inter, system-ui, sans-serif";

/* ---------- dates and periods ---------- */
const ymd = (d) => d.toISOString().slice(0, 10);
const parse = (s) => new Date(s + "T00:00:00Z");
function range(s, e) { const out = []; for (let d = parse(s); d <= parse(e); d = new Date(d.getTime() + 864e5)) out.push(ymd(d)); return out; }
function shiftYear(s, n) { const y = +s.slice(0, 4) + n, md = s.slice(4); return md === "-02-29" ? null : y + md; }
function dayLabel(s) { const d = parse(s); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; }

function buildPeriods(first, last) {
  const out = []; const f = parse(first), l = parse(last);
  for (let y = f.getUTCFullYear(), m = f.getUTCMonth(); ; m++) {
    if (m > 11) { m = 0; y++; }
    const mEnd = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    for (const h of [1, 2]) {
      const s = new Date(Date.UTC(y, m, h === 1 ? 1 : 16)), e = new Date(Date.UTC(y, m, h === 1 ? 15 : mEnd));
      if (s > l) return out.reverse();
      if (e < f) continue;
      // the running period ends on the last day with data, so charts never show empty days
      const complete = e <= l, end = complete ? e : l;
      out.push({ id: `${y}-${String(m + 1).padStart(2, "0")}-H${h}`, start: ymd(s), end: ymd(end), complete,
        label: complete ? `${s.getUTCDate()}–${e.getUTCDate()} ${MON[m]} ${y}` : `${s.getUTCDate()} ${MON[m]} ${y} – Today` });
    }
  }
}
const periodById = (id) => S.periods.find((p) => p.id === id);
function prevPeriod(p) {
  if (p.custom) { const n = range(p.start, p.end).length, e = new Date(parse(p.start).getTime() - 864e5), s = new Date(e.getTime() - (n - 1) * 864e5); return { start: ymd(s), end: ymd(e) }; }
  const i = S.periods.indexOf(p); return S.periods[i + 1] || null;
}
function customPeriod(a, b) {
  const da = parse(a), db = parse(b), same = da.getUTCFullYear() === db.getUTCFullYear();
  const lab = (d, y) => `${d.getUTCDate()} ${MON[d.getUTCMonth()]}${y ? " " + d.getUTCFullYear() : ""}`;
  return { id: "custom", custom: true, complete: true, start: a, end: b, label: `${lab(da, !same)} – ${lab(db, true)}` };
}

/* ---------- series access ---------- */
function take(arr, dates) { return dates.map((d) => { const i = d == null ? undefined : S.idx.get(d); return i == null || !arr ? null : arr[i]; }); }
const mean = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null; };
const sum = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) : null; };
const has = (a) => a.some((x) => x != null);
const region = () => S.meta.regions[S.region];
/** View name with its flag when the view is one country. */
const rname = () => (region().countries.length === 1 ? `${region().name} ${flag(region().countries[0])}` : region().name);
/** Colours for highlighted markets: crest red first, then the categorical slots (red slot left out). */
const pick = (i) => [tok().red, ...S.meta.slots.slice(0, 7)][i];

/** Price shown for the selected region: demand-weighted average for Europe, Iberia and the Nordics,
    the market's own zone otherwise (GB in £ or €). */
function priceSel() {
  const w = S.D.price_region && S.D.price_region[S.region];
  if (w) { const multi = region().countries.length > 1, lab = multi ? "demand-weighted" : "average of zones";
    return { arr: w, unit: "€/MWh", label: lab, key: `${region().name} (${lab})` }; }
  const z = region().zones[0];
  return { arr: priceArr(z), unit: priceUnit(z), label: z, key: z };
}
function priceArr(z) { return z === "GB" && S.cur === "GBP" && S.D.price_gbp && S.D.price_gbp.GB ? S.D.price_gbp.GB : S.D.price[z] || []; }
const priceUnit = (z) => (z === "GB" && S.cur === "GBP" ? "£/MWh" : "€/MWh");
function genFor(dates) {
  const g = S.D.gen[S.region] || {}; const out = {};
  for (const t of Object.keys(S.meta.tech_colors)) if (g[t]) out[t] = take(g[t], dates);
  return out;
}
function totalGen(gen, dates) { return dates.map((_, i) => sum(Object.values(gen).map((s) => s[i]))); }

/** Flows touching the region, oriented as imports into it. Europe: net imports per tracked market. */
function borderSeries(dates) {
  const R = new Set(region().countries); const out = {};
  for (const [k, arr] of Object.entries(S.D.flows)) {
    const [a, b] = k.split("-");
    if (S.region === "europe") {
      if (R.has(a)) (out[a] = out[a] || dates.map(() => null)) && add(out[a], take(arr, dates), -1);
      if (R.has(b)) (out[b] = out[b] || dates.map(() => null)) && add(out[b], take(arr, dates), 1);
    } else if (R.has(a) !== R.has(b)) {
      const partner = R.has(a) ? b : a, sign = R.has(a) ? -1 : 1;
      out[partner] = out[partner] || dates.map(() => null); add(out[partner], take(arr, dates), sign);
    }
  }
  return out;
  function add(acc, v, sign) { v.forEach((x, i) => { if (x != null) acc[i] = (acc[i] || 0) + sign * x; }); return true; }
}

/** Stable colours per region: entities ranked by volume over the full history, top 7 get a slot. */
const colourCache = {};
function entityColours() {
  if (colourCache[S.region]) return colourCache[S.region];
  const all = borderSeries(S.D.dates); const rank = Object.entries(all).map(([k, v]) => [k, sum(v.map((x) => (x == null ? null : Math.abs(x)))) || 0])
    .sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  const map = {}; rank.forEach((k, i) => (map[k] = i < 7 ? S.meta.slots[i] : null));
  return (colourCache[S.region] = map);
}

/* ---------- chart helpers ---------- */
function chart(id) {
  const el = $(id);
  if (el.querySelector(".empty")) el.innerHTML = "";
  if (!S.charts[id] || S.charts[id].isDisposed()) S.charts[id] = echarts.init(el, null, { renderer: "svg" });
  return S.charts[id];
}
function empty(id, msg) {
  if (S.charts[id]) { S.charts[id].dispose(); delete S.charts[id]; }
  $(id).innerHTML = `<div class="empty">${msg || "No data for this period yet."}</div>`;
}
function base(t) {
  return { animationDuration: 300, textStyle: { fontFamily: font, color: t.ink2, fontSize: 11 },
    tooltip: { trigger: "axis", backgroundColor: t.card, borderColor: t.line, textStyle: { color: t.ink, fontSize: 12, fontFamily: font },
      axisPointer: { type: "line", lineStyle: { color: t.ink3, width: 1 } }, confine: true } };
}
function axisX(t, labels, show = true) {
  return { type: "category", data: labels, boundaryGap: true, axisLine: { lineStyle: { color: t.line } }, axisTick: { show: false },
    axisLabel: { show, color: t.ink2, fontSize: 10, hideOverlap: true } };
}
function axisY(t, name) {
  return { type: "value", name, nameTextStyle: { color: t.ink2, fontSize: 10, align: "left" }, splitNumber: 4,
    axisLabel: { color: t.ink2, fontSize: 10, formatter: (v) => (Math.abs(v) >= 10000 ? fmt(v / 1000, 0) + "k" : fmt(v, Math.abs(v) < 10 && v % 1 ? 1 : 0)) },
    splitLine: { lineStyle: { color: t.line2 } } };
}
const legend = (t, extra = {}) => ({ top: 0, right: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, itemGap: 12,
  textStyle: { color: t.ink, fontSize: 11 }, ...extra });

/* ---------- render ---------- */
function render() {
  const p = S.period, t = tok();
  const dates = range(p.start, p.end);
  const ly = dates.map((d) => shiftYear(d, -1)), ly2 = dates.map((d) => shiftYear(d, -2));
  const pp = prevPeriod(p), pdates = pp ? range(pp.start, pp.end) : [];
  const labels = dates.map(dayLabel);
  const gen = genFor(dates);
  const ctx = { p, t, dates, ly, ly2, pdates, labels, gen };
  renderKpis(ctx); renderMix(ctx); renderDaily(ctx); renderMap(ctx); renderFlows(ctx); renderPrice(ctx); renderWeather(ctx);
  footer();
  writeHash();
}

const gw = (v) => (v == null ? null : v / 1000);
function delta(cur, ref, unit = "%") {
  if (cur == null || ref == null || (unit === "%" && !ref)) return "–";
  const d = unit === "%" ? ((cur - ref) / Math.abs(ref)) * 100 : cur - ref;
  const nd = unit === "GW" ? 2 : 1, eps = unit === "GW" ? 0.005 : 0.05;
  const [arrow, cls] = d > eps ? ["▲", "pos"] : d < -eps ? ["▼", "neg"] : ["■", ""];
  return `<b class="${cls}">${arrow} ${d > 0 ? "+" : ""}${fmt(d, nd)}${unit === "%" ? "%" : " " + unit}</b>`;
}
function renderKpis({ dates, ly, pdates, gen }) {
  const ps = priceSel(), P = ps.arr;
  const price = mean(take(P, dates)), priceP = mean(take(P, pdates)), priceL = mean(take(P, ly));
  const L = S.D.load[S.region] || [];
  const dem = mean(take(L, dates)), demL = mean(take(L, ly));
  const genL = genFor(ly);
  const share = (g, ds) => { const tot = sum(totalGen(g, ds)); const r = sum(RENEW.filter((k) => g[k]).map((k) => sum(g[k]))); return tot ? (r / tot) * 100 : null; };
  const res = share(gen, dates), resL = share(genL, ly);
  const bs = borderSeries(dates), bsL = borderSeries(ly);
  let imp = netOver(bs, dates), impL = netOver(bsL, ly);
  if (S.region === "europe") { imp = extNet(dates); impL = extNet(ly); }
  const W = (S.D.weather[S.region] || {}).temp_pw || [];
  const tmp = mean(take(W, dates)), tmpL = mean(take(W, ly)), tmpP = mean(take(W, pdates));
  const demP = mean(take(L, pdates)), resP = share(genFor(pdates), pdates);
  const impP = S.region === "europe" ? extNet(pdates) : netOver(borderSeries(pdates), pdates);
  const items = [
    { l: `Day-ahead base · ${ps.label}`, v: fmt(price, 1), u: ps.unit, d: [`${delta(price, priceP)} vs prev.`, `${delta(price, priceL)} YoY`] },
    { l: "Demand", v: fmt(dem == null ? null : dem / 24, 1), u: "GW avg", d: [`${delta(dem, demP)} vs prev.`, `${delta(dem, demL)} YoY`] },
    { l: "Renewable share of generation", v: fmt(res, 1), u: "%", d: [`${delta(res, resP, "pp")} vs prev.`, `${delta(res, resL, "pp")} YoY`] },
    { l: S.region === "europe" ? `Net imports from outside the ${region().countries.length} markets` : `Net imports · ${rname()}`, v: fmt(imp == null ? null : imp / 1000, 2), u: "GW",
      d: [`${delta(gw(imp), gw(impP), "GW")} vs prev.`, `${delta(gw(imp), gw(impL), "GW")} YoY`] },
    { l: "Temperature", v: fmt(tmp, 1), u: "°C", d: [`${delta(tmp, tmpP, "°C")} vs prev.`, `${delta(tmp, tmpL, "°C")} YoY`] },
  ];
  $("kpis").innerHTML = items.map((k) => `<div class="kpi"><div class="l">${k.l}</div><div class="v">${k.v}<small>${k.u}</small></div>
    <div class="d">${k.d.map((x) => `<span>${x}</span>`).join("")}</div></div>`).join("");
}
function netOver(b, ds) { return mean(ds.map((_, i) => sum(Object.values(b).map((s) => s[i])))); }
function extNet(dates) {
  const R = new Set(region().countries);
  const daily = dates.map(() => null);
  for (const [k, arr] of Object.entries(S.D.flows)) {
    const [a, b] = k.split("-"); if (R.has(a) === R.has(b)) continue;
    take(arr, dates).forEach((x, i) => { if (x != null) daily[i] = (daily[i] || 0) + (R.has(a) ? -x : x); });
  }
  return mean(daily);
}

function renderMix({ t, gen }) {
  const rows = Object.entries(gen).map(([k, s]) => [k, sum(s)]).filter(([, v]) => v != null && v > 0);
  const total = rows.reduce((a, [, v]) => a + v, 0);
  if (!total) { $("h-mix").textContent = ""; return empty("mix"); }
  $("h-mix").textContent = `Share of ${fmt(total / 1000, 2)} TWh generated in the period`;
  const c = chart("mix"), colors = S.meta.tech_colors;
  c.setOption({
    ...base(t), tooltip: { trigger: "item", backgroundColor: t.card, borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
      formatter: (q) => `<b>${q.name}</b><br>${fmt(q.value / 1000, 2)} TWh · ${fmt(q.percent, 1)}%` },
    legend: { selectedMode: false, orient: "vertical", left: 182, top: "middle", icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 8,
      textStyle: { color: t.ink, fontSize: 11, rich: { p: { color: t.ink2, width: 40, align: "right" } } },
      formatter: (n) => { const r = rows.find((x) => x[0] === n); return `${n}  {p|${fmt((r[1] / total) * 100, 1)}%}`; } },
    series: [{ type: "pie", radius: [58, 88], center: [92, "50%"], avoidLabelOverlap: true, label: { show: false },
      itemStyle: { borderColor: t.card, borderWidth: 2, borderRadius: 3 }, emphasis: { scale: false },
      data: rows.sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ name: k, value: v, itemStyle: { color: colors[k] } })) }],
    title: { text: `${fmt(total / 1000, 1)}`, subtext: "TWh", left: 92, top: "center", textAlign: "center", itemGap: 2,
      textStyle: { color: t.ink, fontSize: 18, fontWeight: 600, fontFamily: font }, subtextStyle: { color: t.ink2, fontSize: 11 } },
  }, true);
}

/** Click a technology (legend or bar) to move it to the base of each bar with its daily share,
    the others fade and each bar shows its total; click it again to reset. */
function renderDaily({ t, labels, gen, dates }) {
  let techs = Object.keys(gen).filter((k) => has(gen[k]));
  if (!techs.length) return empty("daily");
  const f = techs.includes(S.focus) ? S.focus : null;
  if (f) techs = [f, ...techs.filter((k) => k !== f)];
  const tot = dates.map((_, i) => sum(techs.map((k) => gen[k][i])));
  const c = chart("daily");
  $("h-daily").textContent = f ? `GWh per day · ${f} share at the base · click again to reset` : "GWh per day · click a technology to compare";
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", top: 0, itemGap: 8, textStyle: { color: t.ink, fontSize: 10 },
      data: Object.keys(S.meta.tech_colors).filter((k) => techs.includes(k)), selected: Object.fromEntries(techs.map((k) => [k, true])),
      inactiveColor: t.ink3 }),
    grid: { left: 40, right: 8, top: f ? 74 : 52, bottom: 24 },
    xAxis: axisX(t, labels), yAxis: axisY(t, ""),
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : fmt(v, 0) + " GWh") },
    series: [
      ...techs.map((k) => ({ name: k, type: "bar", stack: "g", barCategoryGap: "22%", data: gen[k],
        itemStyle: { color: S.meta.tech_colors[k], borderColor: t.card, borderWidth: 1, opacity: f && k !== f ? 0.28 : 1 },
        label: k === f ? { show: true, position: "insideBottom", rotate: 90, align: "left", verticalAlign: "middle", distance: 4, fontSize: 9, fontWeight: 600, color: "#fff",
          formatter: (q) => (tot[q.dataIndex] && q.value != null ? fmt((q.value / tot[q.dataIndex]) * 100, 0) + "%" : "") } : { show: false } })),
      ...(f ? [{ name: "Total", type: "bar", stack: "g", data: tot.map((v) => (v == null ? null : 0)), itemStyle: { color: "transparent" }, tooltip: { show: false },
        label: { show: true, position: "top", rotate: 90, align: "left", verticalAlign: "middle", distance: 4, fontSize: 9, color: t.ink2,
          formatter: (q) => (tot[q.dataIndex] == null ? "" : fmt(tot[q.dataIndex], 0)) } }] : []),
    ],
  }, true);
  const toggle = (name) => { if (!S.meta.tech_colors[name]) return; S.focus = S.focus === name ? null : name; renderDaily({ t, labels, gen, dates }); };
  c.off("legendselectchanged"); c.off("click");
  c.on("legendselectchanged", (e) => toggle(e.name));
  c.on("click", (e) => { if (e.componentType === "series") toggle(e.seriesName); });
}

let GEO = null, ANCHORS = null, DL = null;
// claude.ai preview only: GitHub Pages has no window.claude and downloads directly
if (window.claude && window.claude.use) window.claude.use("downloads").then((d) => { DL = d; }).catch(() => {});

/** Map feature (a country, or a bidding zone of NO, SE, DK) -> tracked country code, if any. */
let FEAT = null;
function featCountry(name) {
  if (!FEAT) { FEAT = { LU: "DE" }; for (const [c, i] of Object.entries(S.meta.countries)) { FEAT[c] = c; for (const z of i.zones) FEAT[z] = c; } }
  return FEAT[name] || null;
}
const viewOf = (cc) => S.meta.countries[cc] && S.meta.countries[cc].view;
const TABS = [["europe", "Europe", "EU"], ["es", "Spain", "ES"], ["fr", "France", "FR"], ["de", "Germany", "DE"], ["gb", "GB", "GB"]];
const EU_FRAME = [[2600, 5330], [5900, 1330]];
let BBOX = null;  // country code -> [xmin, ymin, xmax, ymax] in LAEA km
function countryBoxes() {
  if (BBOX) return BBOX; BBOX = {};
  for (const f of GEO.features) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const walk = (c) => { if (typeof c[0] === "number") { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(walk); };
    walk(f.geometry.coordinates); BBOX[f.properties.name] = [x0, y0, x1, y1];
  }
  return BBOX;
}
/** Frame for the selected market: its countries plus the far ends of its interconnections, padded,
    then widened to the chart's aspect ratio so the market sits centred. */
function frameFor(lines, w, h) {
  if (S.region === "europe") return EU_FRAME;
  const B = countryBoxes(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  const R = new Set(region().countries);
  for (const [f, bb] of Object.entries(B)) if (R.has(featCountry(f))) { grow(bb[0], bb[1]); grow(bb[2], bb[3]); }
  for (const l of lines) for (const c of [l.a, l.b]) if (ANCHORS[c]) grow(...ANCHORS[c]);
  const pad = 0.1 * Math.max(x1 - x0, y1 - y0); x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  const want = w / h, have = (x1 - x0) / (y1 - y0);
  if (have < want) { const d = ((y1 - y0) * want - (x1 - x0)) / 2; x0 -= d; x1 += d; }
  else { const d = ((x1 - x0) / want - (y1 - y0)) / 2; y0 -= d; y1 += d; }
  return [[x0, y1], [x1, y0]];
}
function renderMap({ t, dates, p }) {
  const isEu = S.region === "europe", R = new Set(region().countries), tracked = Object.keys(S.meta.countries);
  const prices = {}; for (const c of tracked) prices[c] = mean(take(S.D.cprice[c] || [], dates));
  // countries of the view that have several zones show each zone instead of the country average
  const zonal = new Set(isEu ? [] : region().countries.filter((c) => S.meta.countries[c].zones.length > 1));
  for (const c of zonal) for (const z of S.meta.countries[c].zones) prices[z] = mean(take(S.D.price[z] || [], dates));
  const plain = p.label.replace(" · in progress", "");
  $("t-map").innerHTML = isEu ? "Mean day-ahead price by market" : `Interconnections · ${rname()}`;
  $("h-map").textContent = isEu ? `Mean day-ahead price ${plain}, €/MWh`
    : `Mean flow ${plain} · arrow = direction · label = mean price, €/MWh`;
  $("back").hidden = isEu;
  if (!Object.values(prices).some((v) => v != null) && !Object.keys(S.D.flows).length) return empty("map");
  const c = chart("map");
  // flows: only in a market view, only borders that touch the market
  const lines = [];
  if (!isEu) for (const [k, arr] of Object.entries(S.D.flows)) {
    const [a, b] = k.split("-"); if (!(R.has(a) || R.has(b)) || !ANCHORS[a] || !ANCHORS[b]) continue;
    const v = mean(take(arr, dates)); if (v == null) continue;
    lines.push({ k, a, b, from: v >= 0 ? a : b, to: v >= 0 ? b : a, v: Math.abs(v) });
  }
  const vmax = Math.max(1, ...lines.map((l) => l.v));
  const mid = (l) => { const [x1, y1] = ANCHORS[l.from], [x2, y2] = ANCHORS[l.to], k = -0.06; return [(x1 + x2) / 2 - (y2 - y1) * k, (y1 + y2) / 2 + (x2 - x1) * k]; };
  const lineData = lines.map((l) => ({ name: `${cname(l.from)} → ${cname(l.to)}`, value: l.v, coords: [ANCHORS[l.from], ANCHORS[l.to]],
    lineStyle: { width: 1.2 + 6 * Math.sqrt(l.v / vmax), color: t.ink, opacity: 0.85 } }));
  const labelled = new Set([...lines].sort((x, y) => y.v - x.v).filter((l) => l.v >= Math.max(100, 0.12 * vmax)).slice(0, 10).map((l) => l.k));
  const flowLabels = lines.filter((l) => labelled.has(l.k)).map((l) => ({ name: `${cname(l.from)} → ${cname(l.to)}`, value: [...mid(l), l.v] }));
  // countries: selected market in crest red, the other tracked markets lighter, the rest neutral
  const regions = GEO.features.map((f) => f.properties.name).filter((n) => featCountry(n)).map((n) => {
    const on = !isEu && R.has(featCountry(n));
    return { name: n, itemStyle: { areaColor: on ? t.red : t.redSoft, borderColor: t.landEdge, borderWidth: zonal.has(featCountry(n)) ? 1.2 : 0.8 },
      emphasis: { itemStyle: { areaColor: t.red }, label: { show: false } } };
  });
  const pillNames = [...tracked.filter((c) => !zonal.has(c)), ...[...zonal].flatMap((c) => S.meta.countries[c].zones)];
  const pills = pillNames.filter((n) => ANCHORS[n] && prices[n] != null).map((n) => ({ name: n, value: ANCHORS[n] }));
  const W = c.getWidth(), H = c.getHeight();
  c.setOption({
    ...base(t),
    tooltip: { trigger: "item", backgroundColor: t.card, borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
      formatter: (q) => {
        if (q.seriesType === "lines") return `<b>${q.name}</b><br>mean ${fmt(q.value, 0)} MW`;
        const cc = featCountry(q.name);
        if (!cc) return cname(q.name);
        const isZone = q.name !== cc && q.name !== "LU", key = zonal.has(cc) && isZone ? q.name : cc;
        const zs = S.meta.countries[cc].zones, sub = isZone && zonal.has(cc) ? `zone ${q.name}` : zs.length > 1 ? `average of ${zs.join(", ")}` : zs[0];
        return `<b>${cname(cc)}</b> · ${sub}<br>${prices[key] == null ? "no price" : fmt(prices[key], 1) + " €/MWh"}${viewOf(cc) !== S.region ? "<br><span style='color:" + t.ink2 + "'>click to open</span>" : ""}`;
      } },
    geo: { map: "europe", roam: false, aspectScale: 1, boundingCoords: frameFor(lines, W, H), top: 4, bottom: 4, left: 4, right: 4,
      itemStyle: { areaColor: t.land, borderColor: t.landEdge, borderWidth: 0.8 }, emphasis: { disabled: false, itemStyle: { areaColor: t.land }, label: { show: false } },
      select: { disabled: true }, regions, tooltip: { show: true } },
    series: [
      { type: "lines", coordinateSystem: "geo", zlevel: 2, symbol: ["none", "arrow"], symbolSize: 10, data: lineData,
        lineStyle: { curveness: 0.12, cap: "round" }, emphasis: { focus: "self", lineStyle: { opacity: 1 } } },
      { type: "scatter", coordinateSystem: "geo", zlevel: 3, symbolSize: 1, itemStyle: { color: "transparent" }, data: pills,
        label: { show: true, position: "inside", color: t.ink, formatter: (q) => `{c|${q.name}} {v|${fmt(prices[q.name], 0)}}`,
          backgroundColor: t.card, borderColor: t.line, borderWidth: 0.5, borderRadius: 4, padding: [3, 6],
          rich: { c: { fontSize: 10, color: t.ink2, fontWeight: 500 }, v: { fontSize: isEu ? 13 : 11, fontWeight: 600, color: t.ink } } } },
      { type: "scatter", coordinateSystem: "geo", zlevel: 4, symbolSize: 1, itemStyle: { color: "transparent" }, silent: true, tooltip: { show: false },
        label: { show: true, position: "inside", formatter: (q) => `${fmt(q.value[2] / 1000, 1)} GW`, color: t.card, fontSize: 10, fontWeight: 600,
          backgroundColor: t.ink, padding: [2, 5], borderRadius: 3 }, data: flowLabels },
    ],
  }, true);
  c.off("click");
  c.on("click", (q) => { const rk = viewOf(featCountry(q.name)); if (rk && rk !== S.region) { setRegion(rk); render(); } });
}

/** Europe view: daily price of every country (mean of its zones). Click markets in the legend or
    on the chart to highlight them (up to 8) with daily labels; with two or more a table compares them. */
function renderMarketPrices({ t, dates, labels, pdates }) {
  $("t-flows").textContent = "Daily day-ahead price by market";
  $("fsum").innerHTML = "";
  const cs = Object.keys(S.meta.countries).filter((c) => has(take(S.D.cprice[c] || [], dates)));
  S.mk = (S.mk || []).filter((c) => cs.includes(c));
  $("h-flows").textContent = S.mk.length ? `Daily base, €/MWh · click a market again to remove it` : "Daily base, €/MWh · click markets to compare them";
  if (!cs.length) { $("cmp").innerHTML = ""; return empty("flows"); }
  const col = (c) => (S.mk.includes(c) ? pick(S.mk.indexOf(c)) : t.ink3);
  const showLab = S.labels !== false && dates.length <= 62;
  $("lblBtn").hidden = false; $("lblBtn").setAttribute("aria-pressed", String(S.labels !== false));
  const c = chart("flows");
  const ordered = [...cs.filter((x) => !S.mk.includes(x)), ...S.mk];  // highlighted lines drawn last, on top
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", itemGap: 8, icon: "roundRect", itemHeight: 3, itemWidth: 12, data: cs,
      selected: Object.fromEntries(cs.map((x) => [x, true])), textStyle: { color: t.ink, fontSize: 10 } }),
    grid: { left: 40, right: 8, top: 56, bottom: 22 }, xAxis: axisX(t, labels), yAxis: { ...axisY(t, ""), scale: true },
    tooltip: { ...base(t).tooltip, order: "valueDesc", valueFormatter: (v) => (v == null ? "–" : fmt(v, 1) + " €/MWh") },
    series: ordered.map((cc) => { const on = S.mk.includes(cc), dim = S.mk.length && !on;
      return { name: cc, type: "line", data: dim ? [] : take(S.D.cprice[cc], dates), symbol: on ? "circle" : "none", symbolSize: 4, z: on ? 5 : 2,
        lineStyle: { color: col(cc), width: on ? 2.2 : 1.2, opacity: dim ? 0.35 : 0.9 }, itemStyle: { color: col(cc) },
        label: { show: on && showLab, position: "top", fontSize: 9, color: col(cc), fontWeight: 600, formatter: (q) => (q.value == null ? "" : fmt(q.value, 0)) },
        emphasis: { disabled: true } }; }),
  }, true);
  const toggle = (name) => { if (!S.meta.countries[name]) return;
    S.mk = S.mk.includes(name) ? S.mk.filter((x) => x !== name) : S.mk.length < 8 ? [...S.mk, name] : S.mk;
    renderMarketPrices({ t, dates, labels, pdates }); };
  c.off("legendselectchanged"); c.off("click");
  c.on("legendselectchanged", (e) => toggle(e.name));
  c.on("click", (e) => { if (e.componentType === "series") toggle(e.seriesName); });
  compareTable(dates, pdates);
}
function compareTable(dates, pdates) {
  const el = $("cmp");
  if (S.region !== "europe" || (S.mk || []).length < 2) { el.innerHTML = ""; return; }
  const ref = S.mk[0], refMean = mean(take(S.D.cprice[ref], dates));
  const rows = S.mk.map((cc) => {
    const v = take(S.D.cprice[cc], dates), ok = v.filter((x) => x != null), m = mean(v), pm = mean(take(S.D.cprice[cc], pdates));
    const sd = ok.length > 1 ? Math.sqrt(ok.reduce((a, x) => a + (x - m) ** 2, 0) / (ok.length - 1)) : null;
    const iMin = v.indexOf(Math.min(...ok)), iMax = v.indexOf(Math.max(...ok));
    const zs = S.meta.countries[cc].zones;
    return `<tr><th scope="row"><i style="background:${pick(S.mk.indexOf(cc))}"></i>${cname(cc)} ${flag(cc)}<small>${zs.length > 1 ? "avg " + zs.join(", ") : zs[0]}</small></th>
      <td>${fmt(m, 1)}</td><td>${fmt(Math.min(...ok), 1)}<small>${dayLabel(dates[iMin])}</small></td><td>${fmt(Math.max(...ok), 1)}<small>${dayLabel(dates[iMax])}</small></td>
      <td>${fmt(sd, 1)}</td><td>${delta(m, pm)}</td><td>${cc === ref ? "–" : (m - refMean >= 0 ? "+" : "") + fmt(m - refMean, 1)}</td></tr>`;
  }).join("");
  el.innerHTML = `<table><thead><tr><th>Market</th><th>Mean</th><th>Min</th><th>Max</th><th>Std dev</th><th>vs prev.</th><th>vs ${ref}</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">€/MWh, daily base prices. Countries with several zones use the simple mean of their zones.</p>`;
}
function renderFlows(ctx) {
  const { t, dates, labels } = ctx;
  if (S.region === "europe") return renderMarketPrices(ctx);
  $("lblBtn").hidden = true;
  const bs = borderSeries(dates), col = entityColours();
  const keys = Object.keys(bs).filter((k) => has(bs[k]));
  const isEu = false;
  flowSummary(dates);
  borderTable(dates);
  $("t-flows").textContent = isEu ? "Net imports by market" : "Imports and exports by border";
  $("h-flows").innerHTML = isEu ? "Daily mean, GW · above zero = net imports, below = net exports"
    : `Daily mean, GW · above zero = imports into ${rname()}, below = exports`;
  if (!keys.length) return empty("flows");
  const named = keys.filter((k) => col[k]).sort((a, b) => S.meta.slots.indexOf(col[a]) - S.meta.slots.indexOf(col[b]));
  const rest = keys.filter((k) => !col[k]);
  const series = named.map((k) => ({ name: cname(k), data: bs[k].map((v) => (v == null ? null : v / 1000)), color: col[k] }));
  if (rest.length) series.push({ name: "Other", color: OTHER_GREY, data: dates.map((_, i) => { const v = sum(rest.map((k) => bs[k][i])); return v == null ? null : v / 1000; }) });
  const net = dates.map((_, i) => sum(series.map((s) => s.data[i])));
  const c = chart("flows");
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", itemGap: 10, selectedMode: false }),
    grid: { left: 40, right: 8, top: 30, bottom: 22 }, xAxis: axisX(t, labels), yAxis: axisY(t, ""),
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : `${v > 0 ? "+" : ""}${fmt(v, 2)} GW`) },
    series: [
      ...series.map((s) => ({ name: s.name, type: "bar", stack: "f", stackStrategy: "samesign", data: s.data, barCategoryGap: "24%",
        itemStyle: { color: s.color, borderColor: t.card, borderWidth: 1 }, emphasis: { focus: "series" } })),
      { name: isEu ? "Sum" : "Net", type: "line", data: net, symbol: "circle", symbolSize: 4, lineStyle: { color: t.ink, width: 1.5 }, itemStyle: { color: t.ink }, z: 5 },
    ],
  }, true);
}

/** One row per border of the selected market: period imports, exports and net (GWh), mean flow
    and the number of days it imported. Each border-day counts by its daily net flow. */
function borderTable(dates) {
  const bs = borderSeries(dates), rows = [];
  for (const [p, arr] of Object.entries(bs)) {
    const v = arr.filter((x) => x != null); if (!v.length) continue;
    const imp = v.filter((x) => x > 0).reduce((a, x) => a + x, 0) * 24 / 1000, exp = Math.abs(v.filter((x) => x < 0).reduce((a, x) => a + x, 0)) * 24 / 1000;
    rows.push({ p, imp, exp, net: imp - exp, avg: mean(v) / 1000, days: v.filter((x) => x > 0).length, n: v.length });
  }
  if (!rows.length) { $("cmp").innerHTML = ""; return; }
  rows.sort((a, b) => Math.abs(b.imp + b.exp) - Math.abs(a.imp + a.exp));
  const T = rows.reduce((a, r) => ({ imp: a.imp + r.imp, exp: a.exp + r.exp, net: a.net + r.net, avg: a.avg + r.avg }), { imp: 0, exp: 0, net: 0, avg: 0 });
  const sg = (x, nd) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${fmt(Math.abs(x), nd)}`;
  const fl = (c) => (/^[A-Z]{2}$/.test(c) ? " " + flag(c) : "");
  $("cmp").innerHTML = `<table><thead><tr><th>Border</th><th>Imports, GWh</th><th>Exports, GWh</th><th>Net, GWh</th><th>Mean flow, GW</th><th>Days importing</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><th scope="row">${cname(r.p)}${fl(r.p)}</th><td>${fmt(r.imp, 0)}</td><td>${fmt(r.exp, 0)}</td><td>${sg(r.net, 0)}</td><td>${sg(r.avg, 2)}</td><td>${r.days} / ${r.n}</td></tr>`).join("") +
    `</tbody><tfoot><tr><th scope="row">Total</th><td>${fmt(T.imp, 0)}</td><td>${fmt(T.exp, 0)}</td><td>${sg(T.net, 0)}</td><td>${sg(T.avg, 2)}</td><td></td></tr></tfoot></table>`;
}
/** Period totals of physical flows across the region's outer borders (for Europe: the 9 markets
    with the rest of Europe). Each border-day counts as import or export by its daily net flow. */
function flowSummary(dates) {
  const R = new Set(region().countries); let imp = 0, exp = 0, n = 0;
  for (const [k, arr] of Object.entries(S.D.flows)) {
    const [a, b] = k.split("-"); if (R.has(a) === R.has(b)) continue;
    take(arr, dates).forEach((x) => { if (x == null) return; n++; const v = (R.has(a) ? -x : x) * 24 / 1000; if (v > 0) imp += v; else exp -= v; });
  }
  if (!n) { $("fsum").innerHTML = ""; return; }
  const twh = (v) => (v >= 1000 ? `${fmt(v / 1000, 2)} <small>TWh</small>` : `${fmt(v, 0)} <small>GWh</small>`);
  const net = imp - exp, days = dates.length;
  const eu = S.region === "europe";
  $("fsum").innerHTML = [[eu ? "Imports from rest of Europe" : "Imports", twh(imp), `${fmt(imp / days / 24, 2)} GW avg`], [eu ? "Exports to rest of Europe" : "Exports", twh(exp), `${fmt(exp / days / 24, 2)} GW avg`],
    ["Net", `${net >= 0 ? "+" : "−"}${twh(Math.abs(net))}`, net >= 0 ? "net importer" : "net exporter"]]
    .map(([l, v, d]) => `<div><span class="l">${l}</span><span class="v">${v}</span><span class="d">${d}</span></div>`).join("");
}
function renderPrice({ t, dates, ly, ly2, labels, p }) {
  const ps = priceSel(), P = ps.arr, unit = ps.unit, isGB = ps.label === "GB";
  $("cur").hidden = !isGB || !(S.D.price_gbp && S.D.price_gbp.GB);
  for (const b of $("cur").children) b.setAttribute("aria-pressed", String(b.dataset.c === S.cur));
  $("h-price").textContent = `Daily base, ${unit} · ${isGB ? "GB, Elexon MID" : ps.label === "demand-weighted" ? "demand-weighted average" : ps.label}`;
  const cur = take(P, dates), a = take(P, ly), b = take(P, ly2);
  if (!has(cur) && !has(a)) return empty("price");
  const y = +p.start.slice(0, 4);
  const c = chart("price");
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", data: [String(y), String(y - 1), String(y - 2)] }),
    grid: { left: 40, right: 8, top: 30, bottom: 22 }, xAxis: axisX(t, labels), yAxis: { ...axisY(t, ""), scale: true },
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : fmt(v, 1) + " " + unit) },
    series: [
      { name: String(y - 2), type: "line", data: b, symbol: "none", lineStyle: { color: t.ink3, width: 1.5, type: [2, 3] }, itemStyle: { color: t.ink3 } },
      { name: String(y - 1), type: "line", data: a, symbol: "none", lineStyle: { color: t.ink2, width: 1.5, type: [6, 4] }, itemStyle: { color: t.ink2 } },
      { name: String(y), type: "line", data: cur, symbol: "circle", symbolSize: 5, showSymbol: dates.length <= 16, lineStyle: { color: t.red, width: 2 },
        itemStyle: { color: t.red, borderColor: t.card, borderWidth: 1 }, z: 5 },
    ],
  }, true);
}

function renderWeather({ t, dates, ly, ly2, labels, p }) {
  const W = S.D.weather[S.region] || {};
  const g = (k, ds) => take(W[k] || [], ds);
  if (!has(g("temp_pw", dates)) && !has(g("precip_mm", dates)) && !has(g("wind_ms", dates))) return empty("wx", "No weather data for this period yet.");
  const c = chart("wx"), H = c.getHeight(), gap = 40, top0 = 50, h = (H - top0 - 22 - 2 * gap) / 3;
  const grids = [0, 1, 2].map((i) => ({ left: 40, right: 8, top: top0 + i * (h + gap), height: h }));
  const vars = [["temp_pw", "Temperature · °C", "°C"], ["precip_mm", "Precipitation · mm/day", "mm"], ["wind_ms", "Wind at 10 m · m/s", "m/s"]];
  const y = +p.start.slice(0, 4), years = [[y, dates], [y - 1, ly], [y - 2, ly2]];
  // same look as the price chart: this year in blue, last year dashed grey, two years ago dotted light grey
  const look = [{ color: t.red, type: "solid", width: 2 }, { color: t.ink2, type: [6, 4], width: 1.5 }, { color: t.ink3, type: [2, 3], width: 1.5 }];
  const series = [];
  vars.forEach(([k, , u], i) => years.forEach(([yy, ds], j) => {
    const data = g(k, ds), vf = (v) => (v == null ? "–" : fmt(v, 1) + " " + u);
    if (k === "precip_mm") series.push({ name: String(yy), type: "bar", xAxisIndex: i, yAxisIndex: i, data, barGap: "10%", barCategoryGap: "28%",
      itemStyle: { color: look[j].color, borderRadius: [2, 2, 0, 0] }, tooltip: { valueFormatter: vf }, z: 3 - j });
    else series.push({ name: String(yy), type: "line", xAxisIndex: i, yAxisIndex: i, data, symbol: "none", z: 5 - j,
      lineStyle: { color: look[j].color, width: look[j].width, type: look[j].type }, itemStyle: { color: look[j].color }, tooltip: { valueFormatter: vf } });
  }));
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", data: [String(y), String(y - 1), String(y - 2)] }),
    title: vars.map(([, x], i) => ({ text: x, left: 0, top: grids[i].top - 24, textStyle: { fontSize: 11, fontWeight: 500, color: t.ink, fontFamily: font } })),
    grid: grids,
    xAxis: [0, 1, 2].map((i) => ({ ...axisX(t, labels, i === 2), gridIndex: i })),
    yAxis: [0, 1, 2].map((i) => ({ ...axisY(t, ""), gridIndex: i, splitNumber: 2, scale: i !== 1 })),
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: { ...base(t).tooltip },
    series,
  }, true);
}

/* ---------- xlsx ---------- */
function download() {
  if (!window.XLSX) return alertLater();
  const p = S.period, r = region(), dates = range(p.start, p.end), ly = dates.map((d) => shiftYear(d, -1)), ly2 = dates.map((d) => shiftYear(d, -2));
  const D = (s) => (s ? new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) : null), wb = XLSX.utils.book_new();
  const sheet = (name, rows, widths) => { const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: "yyyy-mm-dd" }); ws["!cols"] = widths.map((w) => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, name); };
  const kp = [...document.querySelectorAll(".kpi")].map((k) => [k.querySelector(".l").textContent, num(k.querySelector(".v").firstChild.textContent), k.querySelector("small").textContent, [...k.querySelectorAll(".d span")].map((x) => x.textContent).join(" · ")]);
  sheet("Summary", [["BECC Power Monitor"], ["Region", r.name], ["Period", p.label], ["Exported (UTC)", new Date().toISOString().slice(0, 16).replace("T", " ")],
    ["Data updated (UTC)", S.meta.status.updated_utc || ""], [], ["Metric", "Value", "Unit", "Comparison"], ...kp], [36, 14, 10, 40]);
  // prices
  const zones = r.zones.filter((z) => S.D.price[z]), gbp = zones.includes("GB") && S.D.price_gbp && S.D.price_gbp.GB;
  const ps = priceSel(), P = ps.arr, u = ps.unit, y0 = +p.start.slice(0, 4), wtd = ps.label === "demand-weighted";
  sheet("Prices", [["Date", ...zones.map((z) => `${z} (€/MWh)`), ...(gbp ? ["GB (£/MWh)"] : []), ...(wtd ? [`${ps.key} (€/MWh)`] : []),
      `${ps.key} ${y0 - 1} same day (${u})`, `${ps.key} ${y0 - 2} same day (${u})`],
    ...dates.map((d, i) => [D(d), ...zones.map((z) => take(S.D.price[z], [d])[0]), ...(gbp ? [take(S.D.price_gbp.GB, [d])[0]] : []), ...(wtd ? [take(P, [d])[0]] : []),
      take(P, [ly[i]])[0], take(P, [ly2[i]])[0]])],
    [12, ...zones.map(() => 13), ...(gbp ? [13] : []), ...(wtd ? [26] : []), 30, 30]);
  // generation
  const g = genFor(dates), techs = Object.keys(g), L = take(S.D.load[S.region] || [], dates);
  sheet("Generation", [["Date", ...techs.map((k) => `${k} (GWh)`), "Total (GWh)", "Demand (GWh)"],
    ...dates.map((d, i) => [D(d), ...techs.map((k) => g[k][i]), sum(techs.map((k) => g[k][i])), L[i]])], [12, ...techs.map(() => 14), 12, 13]);
  // flows: by border (oriented to the region) and raw pairs
  const bs = borderSeries(dates), bk = Object.keys(bs);
  sheet(S.region === "europe" ? "Net imports" : "Borders", [["Date", ...bk.map((k) => `${cname(k)} (MW, + = import)`), "Net (MW)"],
    ...dates.map((d, i) => [D(d), ...bk.map((k) => round(bs[k][i])), round(sum(bk.map((k) => bs[k][i])))])], [12, ...bk.map(() => 18), 12]);
  const R = new Set(r.countries), pairs = Object.keys(S.D.flows).filter((k) => { const [a, b] = k.split("-"); return S.region === "europe" || R.has(a) || R.has(b); });
  sheet("Flows by pair", [["Pair", "Mean (MW, + = first → second)", "Min daily", "Max daily"],
    ...pairs.map((k) => { const v = take(S.D.flows[k], dates).filter((x) => x != null); const [a, b] = k.split("-");
      return [`${a} → ${b}`, round(mean(v)), v.length ? Math.min(...v) : null, v.length ? Math.max(...v) : null]; }),
    [], ["Date", ...pairs.map((k) => k.replace("-", " → "))], ...dates.map((d) => [D(d), ...pairs.map((k) => take(S.D.flows[k], [d])[0])])], [12, ...pairs.map(() => 11)]);
  // weather
  const W = S.D.weather[S.region] || {}, w = (k, ds) => take(W[k] || [], ds);
  sheet("Weather", [["Date", "Temperature (°C)", "Precipitation (mm)", "Wind 10 m (m/s)", "Temperature last year (°C)", "Wind last year (m/s)"],
    ...dates.map((d, i) => [D(d), w("temp_pw", [d])[0], w("precip_mm", [d])[0], w("wind_ms", [d])[0], w("temp_pw", [ly[i]])[0], w("wind_ms", [ly[i]])[0]])], [12, 16, 18, 16, 24, 20]);
  sheet("Sources", [["Source", "Licence", "Used for", "URL"], ...S.meta.sources.map((s) => [s.name, s.licence, s.used_for, s.url]), [],
    ["Notes"], ...Object.values(S.meta.notes).map((n) => [n]), ["Generation and demand are GWh per day (daily mean MW × 24). Times are CET/CEST calendar days."]], [32, 18, 70, 34]);
  const filename = `BECC_Power_${r.name.replace(/\s+/g, "")}_${p.start}_${p.end}.xlsx`;
  if (DL) {  // inside a claude.ai artifact the sandbox blocks plain downloads; the platform saves the file
    const data = new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array", compression: true }));
    DL.save({ filename, data }).catch((e) => console.warn("download", e && e.code));
  } else XLSX.writeFile(wb, filename, { compression: true });
  function round(v) { return v == null ? null : Math.round(v); }
  function num(x) { const v = parseFloat(String(x).replace(/,/g, "")); return isFinite(v) ? v : null; }
}
function alertLater() { $("download").disabled = true; setTimeout(() => { $("download").disabled = false; if (window.XLSX) download(); }, 1200); }

/* ---------- state ---------- */
function readHash() { const h = new URLSearchParams(location.hash.slice(1)); return { region: h.get("region"), period: h.get("period"), from: h.get("from"), to: h.get("to") }; }
function writeHash() {
  const p = S.period.custom ? `period=custom&from=${S.period.start}&to=${S.period.end}` : `period=${S.period.id}`;
  history.replaceState(null, "", `#region=${S.region}&${p}`);
}

function setRegion(k, keepZone) {
  S.region = k;
  for (const b of $("region").children) b.setAttribute("aria-selected", String(b.dataset.k === k));
  const item = $("moreList").querySelector(`[data-k="${k}"]`);
  $("more").innerHTML = item ? `${item.innerHTML}<i aria-hidden="true">▾</i>` : `<span>Others</span><i aria-hidden="true">▾</i>`;
  $("more").classList.toggle("on", !!item);
  const zones = region().zones.filter((z) => S.D.price[z]);
  if (!keepZone || !zones.includes(S.zone)) S.zone = zones[0] || region().zones[0];
}
function setPeriod(id, custom) {
  S.period = custom || periodById(id) || S.periods.find((p) => p.complete) || S.periods[0];
  const sel = $("period"), opt = sel.querySelector('option[value="custom"]');
  if (S.period.custom) {
    const o = opt || sel.insertBefore(document.createElement("option"), sel.firstChild); o.value = "custom"; o.textContent = S.period.label;
  } else if (opt) opt.remove();
  sel.value = S.period.id;
  $("from").value = S.period.start; $("to").value = S.period.end;
  if (S.period.custom) { $("prev").disabled = S.period.start <= S.meta.first_date; $("next").disabled = S.period.end >= S.lastFull; return; }
  const i = S.periods.indexOf(S.period);
  $("next").disabled = i <= 0; $("prev").disabled = i >= S.periods.length - 1;
}
/** Moves a custom range by its own length (‹ ›), or a biweekly period by one. */
function stepPeriod(dir) {
  const p = S.period;
  if (p.custom) {
    const n = range(p.start, p.end).length * dir, sh = (d) => ymd(new Date(parse(d).getTime() + n * 864e5));
    let a = sh(p.start), b = sh(p.end);
    if (a < S.meta.first_date) { a = S.meta.first_date; } if (b > S.lastFull) { b = S.lastFull; }
    setPeriod(null, customPeriod(a, b));
  } else setPeriod(S.periods[S.periods.indexOf(p) - dir].id);
  render();
}
function applyRange() {
  let a = $("from").value, b = $("to").value;
  if (!a || !b) return toast("Choose a start and an end date");
  if (a > b) [a, b] = [b, a];
  a = a < S.meta.first_date ? S.meta.first_date : a; b = b > S.lastFull ? S.lastFull : b;
  setPeriod(null, customPeriod(a, b)); $("rangePop").hidden = true; $("rangeBtn").setAttribute("aria-expanded", "false"); render();
}


/* ---------- per-chart tools: copy as PNG, expand ---------- */
const ICON = {
  copy: '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.2V3a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  open: '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 7H9V3M3 9h4v4M9 7l4.5-4.5M7 9l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  done: '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
function addCardTools() {
  for (const card of document.querySelectorAll(".card")) {
    const tb = document.createElement("div"); tb.className = "tb";
    tb.innerHTML = `<button data-act="copy" title="Copy chart as PNG" aria-label="Copy chart as PNG">${ICON.copy}</button>` +
      `<button data-act="full" title="Expand" aria-label="Expand chart">${ICON.open}</button>`;
    tb.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; b.dataset.act === "copy" ? copyPng(card, b) : toggleFull(card); });
    card.appendChild(tb);
  }
  const bd = document.createElement("div"); bd.id = "backdrop"; bd.hidden = true; bd.addEventListener("click", () => toggleFull(null)); document.body.appendChild(bd);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && document.querySelector(".card.full")) toggleFull(null); });
}
function toggleFull(card) {
  const open = document.querySelector(".card.full");
  const target = card && card !== open ? card : null;
  if (open) { open.classList.remove("full"); setFullIcon(open, false); }
  if (target) { target.classList.add("full"); setFullIcon(target, true); }
  $("backdrop").hidden = !target;
  document.body.classList.toggle("noscroll", !!target);
  Object.values(S.charts).forEach((c) => c.resize());
  render();
}
function setFullIcon(card, on) {
  const b = card.querySelector('.tb [data-act="full"]');
  b.innerHTML = on ? ICON.close : ICON.open; b.title = on ? "Close" : "Expand"; b.setAttribute("aria-label", on ? "Close expanded chart" : "Expand chart");
}
/** Draws the chart as it is now (selection, focus, hidden years included) with its title onto a PNG. */
async function chartPng(card) {
  const el = card.querySelector(".chart"), c = S.charts[el.id];
  if (!c) throw new Error("no chart");
  const t = tok(), scale = 2, pad = 20;
  const img = new Image();
  await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = c.getDataURL({ type: "svg", backgroundColor: t.card }); });
  const w = c.getWidth(), h = c.getHeight();
  const title = card.querySelector("h2")?.textContent || "", hint = (card.querySelector(".hint")?.textContent || "").split(" · click")[0];
  const meta = `${region().name} · ${S.period.label.replace(" · in progress", "")} · BECC Power Monitor`;
  const g0 = document.createElement("canvas").getContext("2d"); g0.font = `400 11px ${font}`;
  const wrap = (txt) => { const out = []; let line = ""; for (const word of txt.split(" ")) { const tryL = line ? line + " " + word : word;
    if (g0.measureText(tryL).width > w && line) { out.push(line); line = word; } else line = tryL; } if (line) out.push(line); return out; };
  const sub = [...(hint ? wrap(hint) : []), ...wrap(meta)], head = 30 + sub.length * 15 + 8;
  const cv = document.createElement("canvas"); cv.width = (w + 2 * pad) * scale; cv.height = (h + head + pad) * scale;
  const g = cv.getContext("2d"); g.scale(scale, scale);
  g.fillStyle = t.card; g.fillRect(0, 0, w + 2 * pad, h + head + pad);
  g.fillStyle = t.ink; g.font = `600 14px ${font}`; g.fillText(title, pad, pad + 12);
  g.fillStyle = t.ink2; g.font = `400 11px ${font}`; sub.forEach((l, i) => g.fillText(l, pad, pad + 30 + i * 15));
  g.drawImage(img, pad, head, w, h);
  return new Promise((ok) => cv.toBlob(ok, "image/png"));
}
async function copyPng(card, btn) {
  const name = `BECC_${(card.querySelector("h2")?.textContent || "chart").replace(/[^A-Za-z0-9]+/g, "_")}_${S.region}_${S.period.id}.png`;
  const flash = (ok, msg) => { btn.innerHTML = ok ? ICON.done : ICON.copy; toast(msg); setTimeout(() => (btn.innerHTML = ICON.copy), 1500); };
  try {
    // passing the promise keeps the click's permission while the image is drawn (Safari needs this)
    await navigator.clipboard.write([new ClipboardItem({ "image/png": chartPng(card) })]);
    flash(true, "Chart copied as PNG");
  } catch (e) {
    try {  // no clipboard access: save the file instead
      const blob = await chartPng(card);
      if (DL) await DL.save({ filename: name, data: new Uint8Array(await blob.arrayBuffer()) });
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
      flash(true, "Clipboard not available: PNG downloaded");
    } catch (e2) { console.warn(e, e2); flash(false, "Could not copy the chart"); }
  }
}
function toast(msg) {
  let el = $("toast"); if (!el) { el = document.createElement("div"); el.id = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.textContent = msg; el.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove("on"), 1800);
}

async function init() {
  const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); });
  const [meta, D, geo, anchors] = await Promise.all([get("data/meta.json"), get("data/daily.json"), get("geo/europe-laea.json"), get("geo/anchors.json")]);
  S.meta = meta; S.D = D; GEO = geo; ANCHORS = anchors;
  D.dates.forEach((d, i) => S.idx.set(d, i));
  echarts.registerMap("europe", geo);
  // the last day with generation data closes the "complete" test (prices run one day ahead)
  const lastFull = lastDataDay(); S.lastFull = lastFull;
  S.periods = buildPeriods(meta.first_date, lastFull);
  $("updated").textContent = `Data to ${dayLabel(lastFull)} ${lastFull.slice(0, 4)}`;
  $("updated").title = meta.status.updated_utc ? `Updated ${meta.status.updated_utc.slice(0, 16).replace("T", " ")} UTC` : "";
  const tabKeys = TABS.map((x) => x[0]).filter((k) => meta.regions[k]);
  $("region").innerHTML = TABS.filter((x) => meta.regions[x[0]]).map(([k, n, f]) => `<button role="tab" data-k="${k}" title="${meta.regions[k].name}">${n} ${flag(f)}</button>`).join("");
  const others = Object.entries(meta.countries).filter(([, i]) => !tabKeys.includes(i.view)).sort((a, b) => a[1].name.localeCompare(b[1].name));
  $("moreList").innerHTML = others.map(([c, i]) => `<li><button role="menuitem" data-k="${i.view}">${flag(c)}<span>${i.name}</span></button></li>`).join("");
  const closeMore = () => { $("moreList").hidden = true; $("more").setAttribute("aria-expanded", "false"); };
  $("more").addEventListener("click", (e) => { e.stopPropagation(); const l = $("moreList"); l.hidden = !l.hidden; $("more").setAttribute("aria-expanded", String(!l.hidden)); });
  $("moreList").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { closeMore(); setRegion(b.dataset.k); render(); } });
  document.addEventListener("click", (e) => { if (!e.target.closest(".others")) closeMore(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeMore(); });
  $("period").innerHTML = S.periods.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
  const h = readHash();
  setRegion(meta.regions[h.region] ? h.region : "europe");
  if (h.period === "custom" && /^\d{4}-\d\d-\d\d$/.test(h.from || "") && /^\d{4}-\d\d-\d\d$/.test(h.to || "") && h.from <= h.to)
    setPeriod(null, customPeriod(h.from < meta.first_date ? meta.first_date : h.from, h.to > lastFull ? lastFull : h.to));
  else setPeriod(h.period);
  $("region").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setRegion(b.dataset.k); render(); } });
  $("period").addEventListener("change", (e) => { if (e.target.value !== "custom") { setPeriod(e.target.value); render(); } });
  $("prev").addEventListener("click", () => stepPeriod(-1));
  $("next").addEventListener("click", () => stepPeriod(1));
  for (const id of ["from", "to"]) { $(id).min = meta.first_date; $(id).max = lastFull; $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") applyRange(); }); }
  $("applyRange").addEventListener("click", applyRange);
  $("rangeBtn").addEventListener("click", (e) => { e.stopPropagation(); const pop = $("rangePop"); pop.hidden = !pop.hidden; $("rangeBtn").setAttribute("aria-expanded", String(!pop.hidden)); if (!pop.hidden) $("from").focus(); });
  document.addEventListener("click", (e) => { if (!e.target.closest(".range")) { $("rangePop").hidden = true; $("rangeBtn").setAttribute("aria-expanded", "false"); } });
  $("cur").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { S.cur = b.dataset.c; render(); } });
  $("download").addEventListener("click", download);
  $("lblBtn").addEventListener("click", () => { S.labels = S.labels === false; render(); });
  addCardTools();
  $("back").addEventListener("click", () => { setRegion("europe"); render(); });
  addEventListener("resize", debounce(() => { Object.values(S.charts).forEach((c) => c.resize()); render(); }, 150));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);
  render();
}
function lastDataDay() {
  const g = S.D.gen.europe || {}; let last = 0;
  for (const s of Object.values(g)) for (let i = s.length - 1; i > last; i--) if (s[i] != null) { last = i; break; }
  return S.D.dates[last] || S.meta.last_date;
}
function footer() {
  const R = region().countries, ids = ["ec", ...(R.includes("ES") ? ["ree"] : []), ...(R.includes("GB") ? ["elexon", "ecb"] : []), ...(R.includes("DK") ? ["entsoe"] : []), "om"];
  const src = S.meta.sources.filter((x) => ids.includes(x.id)).map((x) => `<a href="${x.url}" target="_blank" rel="noopener">${x.name}</a>`).join(" · ");
  $("foot").innerHTML = `Sources: ${src}`;
}
function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }

init().catch((e) => { console.error(e); $("updated").textContent = "Could not load data: " + e.message; });
