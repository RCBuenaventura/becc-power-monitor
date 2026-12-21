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
const cname = (c) => COUNTRY_NAMES[c] || c;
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
      const complete = e <= l;
      out.push({ id: `${y}-${String(m + 1).padStart(2, "0")}-H${h}`, start: ymd(s), end: ymd(e), complete,
        label: `${s.getUTCDate()}–${e.getUTCDate()} ${MON[m]} ${y}${complete ? "" : " · in progress"}` });
    }
  }
}
const periodById = (id) => S.periods.find((p) => p.id === id);
function prevPeriod(p) { const i = S.periods.indexOf(p); return S.periods[i + 1] || null; }

/* ---------- series access ---------- */
function take(arr, dates) { return dates.map((d) => { const i = d == null ? undefined : S.idx.get(d); return i == null || !arr ? null : arr[i]; }); }
const mean = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null; };
const sum = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) : null; };
const has = (a) => a.some((x) => x != null);
const region = () => S.meta.regions[S.region];

/** Price series for the selected zone and currency (GB can be shown in £, as Elexon publishes it). */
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
    axisLabel: { color: t.ink2, fontSize: 10 }, splitLine: { lineStyle: { color: t.line2 } } };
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

function delta(cur, ref, unit = "%") {
  if (cur == null || ref == null || (unit === "%" && !ref)) return "–";
  const d = unit === "%" ? ((cur - ref) / Math.abs(ref)) * 100 : cur - ref;
  const arrow = d > 0.05 ? "▲" : d < -0.05 ? "▼" : "■";
  return `${arrow} ${d > 0 ? "+" : ""}${fmt(d, 1)}${unit === "%" ? "%" : " " + unit}`;
}
function renderKpis({ dates, ly, pdates, gen }) {
  const z = S.zone, P = priceArr(z);
  const price = mean(take(P, dates)), priceP = mean(take(P, pdates)), priceL = mean(take(P, ly));
  const L = S.D.load[S.region] || [];
  const dem = mean(take(L, dates)), demL = mean(take(L, ly));
  const genL = genFor(ly);
  const share = (g, ds) => { const tot = sum(totalGen(g, ds)); const r = sum(RENEW.filter((k) => g[k]).map((k) => sum(g[k]))); return tot ? (r / tot) * 100 : null; };
  const res = share(gen, dates), resL = share(genL, ly);
  const bs = borderSeries(dates), bsL = borderSeries(ly);
  const net = (b) => { const daily = dates.map((_, i) => sum(Object.values(b).map((s) => s[i]))); return mean(daily); };
  let imp = net(bs), impL = net(bsL);
  if (S.region === "europe") { imp = extNet(dates); impL = extNet(ly); }
  const W = (S.D.weather[S.region] || {}).temp_pw || [];
  const tmp = mean(take(W, dates)), tmpL = mean(take(W, ly));
  const items = [
    { l: `Day-ahead base · ${z}`, v: fmt(price, 1), u: priceUnit(z), d: [`${delta(price, priceP)} vs prev.`, `${delta(price, priceL)} YoY`] },
    { l: "Demand", v: fmt(dem == null ? null : dem / 24, 1), u: "GW avg", d: [`${delta(dem, demL)} YoY`] },
    { l: "Renewable share of generation", v: fmt(res, 1), u: "%", d: [`${delta(res, resL, "pp")} YoY`] },
    { l: S.region === "europe" ? "Net imports from outside the 9 markets" : `Net imports · ${region().name}`, v: fmt(imp == null ? null : imp / 1000, 2), u: "GW",
      d: [imp == null ? "–" : imp >= 0 ? "net importer" : "net exporter", `${fmt(impL == null ? null : impL / 1000, 2)} GW last year`] },
    { l: "Temperature", v: fmt(tmp, 1), u: "°C", d: [`${delta(tmp, tmpL, "°C")} YoY`] },
  ];
  $("kpis").innerHTML = items.map((k) => `<div class="kpi"><div class="l">${k.l}</div><div class="v">${k.v}<small>${k.u}</small></div>
    <div class="d">${k.d.map((x) => `<span>${x}</span>`).join("")}</div></div>`).join("");
}
function extNet(dates) {
  const R = new Set(S.meta.regions.europe.countries);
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
    legend: { orient: "vertical", left: 182, top: "middle", icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 8,
      textStyle: { color: t.ink, fontSize: 11, rich: { p: { color: t.ink2, width: 40, align: "right" } } },
      formatter: (n) => { const r = rows.find((x) => x[0] === n); return `${n}  {p|${fmt((r[1] / total) * 100, 1)}%}`; } },
    series: [{ type: "pie", radius: [58, 88], center: [92, "50%"], avoidLabelOverlap: true, label: { show: false },
      itemStyle: { borderColor: t.card, borderWidth: 2, borderRadius: 3 }, emphasis: { scale: false },
      data: rows.sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ name: k, value: v, itemStyle: { color: colors[k] } })) }],
    title: { text: `${fmt(total / 1000, 1)}`, subtext: "TWh", left: 92, top: "center", textAlign: "center", itemGap: 2,
      textStyle: { color: t.ink, fontSize: 18, fontWeight: 600, fontFamily: font }, subtextStyle: { color: t.ink2, fontSize: 11 } },
  }, true);
}

function renderDaily({ t, labels, gen, dates }) {
  const techs = Object.keys(gen).filter((k) => has(gen[k]));
  if (!techs.length) return empty("daily");
  const c = chart("daily");
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", top: 0, itemGap: 8, textStyle: { color: t.ink, fontSize: 10 } }),
    grid: { left: 40, right: 8, top: 52, bottom: 24 },
    xAxis: axisX(t, labels), yAxis: axisY(t, ""),
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : fmt(v, 0) + " GWh") },
    series: [
      ...techs.map((k) => ({ name: k, type: "bar", stack: "g", barCategoryGap: "22%", data: gen[k], itemStyle: { color: S.meta.tech_colors[k], borderColor: t.card, borderWidth: 1 }, emphasis: { focus: "series" } })),
    ],
  }, true);
}

let GEO = null, ANCHORS = null, DL = null;
// claude.ai preview only: GitHub Pages has no window.claude and downloads directly
if (window.claude && window.claude.use) window.claude.use("downloads").then((d) => { DL = d; }).catch(() => {});
const COUNTRY_REGION = { ES: "iberia", PT: "iberia", FR: "fr", DE: "de", GB: "gb", NO: "nordics", SE: "nordics", DK: "nordics", FI: "nordics" };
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
  for (const c of region().countries) if (B[c]) { grow(B[c][0], B[c][1]); grow(B[c][2], B[c][3]); }
  for (const l of lines) for (const c of [l.a, l.b]) if (ANCHORS[c]) grow(...ANCHORS[c]);
  const pad = 0.1 * Math.max(x1 - x0, y1 - y0); x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  const want = w / h, have = (x1 - x0) / (y1 - y0);
  if (have < want) { const d = ((y1 - y0) * want - (x1 - x0)) / 2; x0 -= d; x1 += d; }
  else { const d = ((x1 - x0) / want - (y1 - y0)) / 2; y0 -= d; y1 += d; }
  return [[x0, y1], [x1, y0]];
}
function renderMap({ t, dates, p }) {
  const isEu = S.region === "europe", R = new Set(region().countries), tracked = S.meta.regions.europe.countries;
  const prices = {}; for (const c of tracked) { const z = S.meta.country_zone[c]; prices[c] = mean(take(S.D.price[z] || [], dates)); }
  const plain = p.label.replace(" · in progress", "");
  $("t-map").textContent = isEu ? "Day-ahead price by market" : `Interconnections · ${region().name}`;
  $("h-map").textContent = isEu ? `Mean day-ahead price ${plain}, €/MWh · click a market to open it`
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
  const regions = tracked.map((cc) => {
    const on = !isEu && R.has(cc), fill = on ? t.red : t.redSoft;
    return { name: cc, itemStyle: { areaColor: fill, borderColor: t.landEdge, borderWidth: 0.8 },
      emphasis: { itemStyle: { areaColor: t.red }, label: { show: false } } };
  });
  const pills = tracked.filter((cc) => ANCHORS[cc] && prices[cc] != null).map((cc) => ({ name: cc, value: ANCHORS[cc] }));
  const W = c.getWidth(), H = c.getHeight();
  c.setOption({
    ...base(t),
    tooltip: { trigger: "item", backgroundColor: t.card, borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
      formatter: (q) => {
        if (q.seriesType === "lines") return `<b>${q.name}</b><br>mean ${fmt(q.value, 0)} MW`;
        const cc = q.name, z = S.meta.country_zone[cc];
        if (!z) return cname(cc);
        return `<b>${cname(cc)}</b> · ${z}<br>${prices[cc] == null ? "no price" : fmt(prices[cc], 1) + " €/MWh"}${COUNTRY_REGION[cc] !== S.region ? "<br><span style='color:" + t.ink2 + "'>click to open</span>" : ""}`;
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
  c.on("click", (q) => { const rk = COUNTRY_REGION[q.name]; if (rk && rk !== S.region) { setRegion(rk); render(); } });
}

function renderFlows({ t, dates, labels }) {
  const bs = borderSeries(dates), col = entityColours();
  const keys = Object.keys(bs).filter((k) => has(bs[k]));
  const isEu = S.region === "europe";
  $("t-flows").textContent = isEu ? "Net imports by market" : "Imports and exports by border";
  $("h-flows").textContent = isEu ? "Daily mean, GW · above zero = net imports, below = net exports"
    : `Daily mean, GW · above zero = imports into ${region().name}, below = exports`;
  if (!keys.length) return empty("flows");
  const named = keys.filter((k) => col[k]).sort((a, b) => S.meta.slots.indexOf(col[a]) - S.meta.slots.indexOf(col[b]));
  const rest = keys.filter((k) => !col[k]);
  const series = named.map((k) => ({ name: cname(k), data: bs[k].map((v) => (v == null ? null : v / 1000)), color: col[k] }));
  if (rest.length) series.push({ name: "Other", color: OTHER_GREY, data: dates.map((_, i) => { const v = sum(rest.map((k) => bs[k][i])); return v == null ? null : v / 1000; }) });
  const net = dates.map((_, i) => sum(series.map((s) => s.data[i])));
  const c = chart("flows");
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", itemGap: 10 }),
    grid: { left: 40, right: 8, top: 30, bottom: 22 }, xAxis: axisX(t, labels), yAxis: axisY(t, ""),
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : `${v > 0 ? "+" : ""}${fmt(v, 2)} GW`) },
    series: [
      ...series.map((s) => ({ name: s.name, type: "bar", stack: "f", stackStrategy: "samesign", data: s.data, barCategoryGap: "24%",
        itemStyle: { color: s.color, borderColor: t.card, borderWidth: 1 }, emphasis: { focus: "series" } })),
      { name: isEu ? "Sum" : "Net", type: "line", data: net, symbol: "circle", symbolSize: 4, lineStyle: { color: t.ink, width: 1.5 }, itemStyle: { color: t.ink }, z: 5 },
    ],
  }, true);
}

function renderPrice({ t, dates, ly, ly2, labels, p }) {
  const P = priceArr(S.zone), unit = priceUnit(S.zone);
  $("cur").hidden = S.zone !== "GB" || !(S.D.price_gbp && S.D.price_gbp.GB);
  for (const b of $("cur").children) b.setAttribute("aria-pressed", String(b.dataset.c === S.cur));
  $("h-price").textContent = `Daily base, ${unit}${S.zone === "GB" ? " · Elexon MID" : ""}`;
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
      { name: String(y), type: "line", data: cur, symbol: "circle", symbolSize: 5, showSymbol: dates.length <= 16, lineStyle: { color: S.meta.slots[0], width: 2 },
        itemStyle: { color: S.meta.slots[0], borderColor: t.card, borderWidth: 1 }, z: 5 },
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
  const look = [{ color: S.meta.slots[0], type: "solid", width: 2 }, { color: t.ink2, type: [6, 4], width: 1.5 }, { color: t.ink3, type: [2, 3], width: 1.5 }];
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
  const P = priceArr(S.zone), u = priceUnit(S.zone), y0 = +p.start.slice(0, 4);
  sheet("Prices", [["Date", ...zones.map((z) => `${z} (€/MWh)`), ...(gbp ? ["GB (£/MWh)"] : []), `${S.zone} ${y0 - 1} same day (${u})`, `${S.zone} ${y0 - 2} same day (${u})`],
    ...dates.map((d, i) => [D(d), ...zones.map((z) => take(S.D.price[z], [d])[0]), ...(gbp ? [take(S.D.price_gbp.GB, [d])[0]] : []), take(P, [ly[i]])[0], take(P, [ly2[i]])[0]])],
    [12, ...zones.map(() => 13), ...(gbp ? [13] : []), 22, 22]);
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
function readHash() { const h = new URLSearchParams(location.hash.slice(1)); return { region: h.get("region"), period: h.get("period"), zone: h.get("zone") }; }
function writeHash() { history.replaceState(null, "", `#region=${S.region}&period=${S.period.id}&zone=${encodeURIComponent(S.zone)}`); }

function setRegion(k, keepZone) {
  S.region = k;
  for (const b of $("region").children) b.setAttribute("aria-selected", String(b.dataset.k === k));
  const zones = region().zones.filter((z) => S.D.price[z]);
  if (!keepZone || !zones.includes(S.zone)) S.zone = zones[0] || region().zones[0];
  $("zone").innerHTML = zones.map((z) => `<option value="${z}"${z === S.zone ? " selected" : ""}>${z}</option>`).join("");
}
function setPeriod(id) {
  S.period = periodById(id) || S.periods.find((p) => p.complete) || S.periods[0];
  $("period").value = S.period.id;
  const i = S.periods.indexOf(S.period);
  $("next").disabled = i <= 0; $("prev").disabled = i >= S.periods.length - 1;
}

async function init() {
  const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); });
  const [meta, D, geo, anchors] = await Promise.all([get("data/meta.json"), get("data/daily.json"), get("geo/europe-laea.json"), get("geo/anchors.json")]);
  S.meta = meta; S.D = D; GEO = geo; ANCHORS = anchors;
  D.dates.forEach((d, i) => S.idx.set(d, i));
  echarts.registerMap("europe", geo);
  // the last day with generation data closes the "complete" test (prices run one day ahead)
  const lastFull = lastDataDay();
  S.periods = buildPeriods(meta.first_date, lastFull);
  $("updated").textContent = `Data to ${dayLabel(lastFull)} ${lastFull.slice(0, 4)}`;
  $("updated").title = meta.status.updated_utc ? `Updated ${meta.status.updated_utc.slice(0, 16).replace("T", " ")} UTC` : "";
  $("region").innerHTML = Object.entries(meta.regions).map(([k, r]) => `<button role="tab" data-k="${k}">${r.name}</button>`).join("");
  $("period").innerHTML = S.periods.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
  const h = readHash();
  setRegion(meta.regions[h.region] ? h.region : "europe");
  if (h.zone && region().zones.includes(h.zone) && D.price[h.zone]) { S.zone = h.zone; $("zone").value = h.zone; }
  setPeriod(h.period);
  $("region").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setRegion(b.dataset.k); render(); } });
  $("period").addEventListener("change", (e) => { setPeriod(e.target.value); render(); });
  $("prev").addEventListener("click", () => { setPeriod(S.periods[S.periods.indexOf(S.period) + 1].id); render(); });
  $("next").addEventListener("click", () => { setPeriod(S.periods[S.periods.indexOf(S.period) - 1].id); render(); });
  $("zone").addEventListener("change", (e) => { S.zone = e.target.value; render(); });
  $("cur").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { S.cur = b.dataset.c; render(); } });
  $("download").addEventListener("click", download);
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
const REGION_SOURCES = { europe: ["ec", "ree", "elexon", "entsoe", "ecb", "om"], iberia: ["ec", "ree", "om"], fr: ["ec", "om"], de: ["ec", "om"],
  gb: ["elexon", "ecb", "ec", "om"], nordics: ["ec", "entsoe", "om"] };
function footer() {
  const ids = REGION_SOURCES[S.region] || [];
  const src = S.meta.sources.filter((x) => ids.includes(x.id)).map((x) => `<a href="${x.url}" target="_blank" rel="noopener">${x.name}</a>`).join(" · ");
  $("foot").innerHTML = `Sources: ${src}`;
}
function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }

init().catch((e) => { console.error(e); $("updated").textContent = "Could not load data: " + e.message; });
