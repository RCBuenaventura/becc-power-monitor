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
  if (a === b) return { id: "custom", custom: true, complete: true, start: a, end: b, label: `${da.getUTCDate()} ${MON[da.getUTCMonth()]} ${da.getUTCFullYear()}` };
  const lab = (d, y) => `${d.getUTCDate()} ${MON[d.getUTCMonth()]}${y ? " " + d.getUTCFullYear() : ""}`;
  return { id: "custom", custom: true, complete: true, start: a, end: b, label: `${lab(da, !same)} – ${lab(db, true)}` };
}

/* ---------- series access ---------- */
function take(arr, dates) { return dates.map((d) => { const i = d == null ? undefined : S.idx.get(d); return i == null || !arr ? null : arr[i]; }); }
const mean = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null; };
const sum = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) : null; };
const has = (a) => a.some((x) => x != null);
/** Markets picked in the Europe price chart (they drive the whole Europe dashboard); null = all. */
const picked = () => (S.region === "europe" && S.mk && S.mk.length ? S.mk : null);
function region() {
  const r = S.meta.regions[S.region], pk = picked();
  if (!pk) return r;
  return { ...r, name: `Europe · ${pk.join(", ")}`, countries: pk, zones: pk.flatMap((c) => S.meta.countries[c].zones) };
}
/** Country of a single-country view with several bidding zones (NO, SE, DK), else null. */
function zonalCountry() { const cs = S.meta.regions[S.region].countries; return cs.length === 1 && S.meta.countries[cs[0]].zones.length > 1 ? cs[0] : null; }
/** Zone choice in a multi-zone country: "sum", "mean" or a zone code. */
const zsel = () => { const c = zonalCountry(); return c ? (S.zs && S.zs[c]) || "sum" : null; };
const AGG = {};
/** Daily series of the current view: generation by technology, demand, weather and the price to show. */
function vdata() {
  const pk = picked(), zc = zonalCountry(), z = zsel();
  if (zc && z !== "sum") {
    const n = S.meta.countries[zc].zones.length, base = { gen: S.D.gen[S.region] || {}, load: S.D.load[S.region] || [], wx: S.D.weather[S.region] || {} };
    if (z === "mean") {
      const div = (a) => a.map((x) => (x == null ? null : x / n));
      return { gen: Object.fromEntries(Object.entries(base.gen).map(([k, a]) => [k, div(a)])), load: div(base.load), wx: base.wx, price: S.D.cprice[zc], zoneNote: `mean of ${n} zones` };
    }
    return { gen: (S.D.zgen && S.D.zgen[z]) || {}, load: (S.D.zload && S.D.zload[z]) || [], wx: base.wx, price: S.D.price[z], zoneNote: z, zonal: true };
  }
  if (!pk) return { gen: S.D.gen[S.region] || {}, load: S.D.load[S.region] || [], wx: S.D.weather[S.region] || {},
    price: (S.D.price_region || {})[S.region] || (zc ? S.D.cprice[zc] : null) };
  const key = pk.join(","); if (AGG[key]) return AGG[key];
  const N = S.D.dates.length, V = pk.map((c) => viewOf(c));
  const gens = V.map((v) => S.D.gen[v] || {}).filter((g) => Object.keys(g).length), loads = V.map((v) => S.D.load[v] || []).filter((l) => l.length);
  const ok = (arrs, i) => arrs.every((a) => a[i] != null);
  const gen = {};
  for (const t of Object.keys(S.meta.tech_colors)) {
    if (!gens.some((g) => g[t])) continue;
    gen[t] = Array.from({ length: N }, (_, i) => (gens.every((g) => Object.values(g).some((a) => a[i] != null)) ? sum(gens.map((g) => (g[t] ? g[t][i] : null))) || 0 : null));
  }
  const load = Array.from({ length: N }, (_, i) => (ok(loads, i) ? sum(loads.map((a) => a[i])) : null));
  const wx = {};
  for (const k of ["temp_pw", "precip_mm", "wind_ms"]) wx[k] = Array.from({ length: N }, (_, i) => {
    let num = 0, den = 0; pk.forEach((c) => { const a = (S.D.weather[viewOf(c)] || {})[k]; if (a && a[i] != null) { num += a[i] * S.meta.countries[c].pop; den += S.meta.countries[c].pop; } });
    return den ? Math.round((num / den) * 10) / 10 : null; });
  const price = Array.from({ length: N }, (_, i) => {
    let num = 0, den = 0; pk.forEach((c) => { const p = (S.D.cprice[c] || [])[i], l = (S.D.load[viewOf(c)] || [])[i]; if (p != null && l != null) { num += p * l; den += l; } });
    return den ? num / den : null; });
  return (AGG[key] = { gen, load, wx, price });
}
/** View name with its flag when the view is one country. */
const rname = () => { const r = region(), z = zsel(); return r.countries.length === 1 ? `${r.name} ${flag(r.countries[0])}${z && z !== "sum" ? " · " + (z === "mean" ? "mean of zones" : z) : ""}` : r.name; };
/** Colours for highlighted markets: crest red first, then the categorical slots (red slot left out). */
const pick = (i) => [tok().red, ...S.meta.slots.slice(0, 7)][i];

/** GB has no open day-ahead source: its price is Elexon's market index, and the views that show it say so. */
const isGB = () => region().countries.length === 1 && region().countries[0] === "GB";
const GB_NOTE = "GB: Elexon market index, not a day-ahead price";
/** Price shown for the selected region: demand-weighted average for Europe, Iberia and the Nordics,
    the market's own zone otherwise (GB in £ or €). */
function priceSel() {
  const vd = vdata(), w = vd.price;
  if (vd.zoneNote) return { arr: w || [], unit: "€/MWh", label: vd.zonal ? vd.zoneNote : "mean of zones", key: `${region().name} (${vd.zonal ? vd.zoneNote : "mean of zones"})` };
  if (w) { const multi = region().countries.length > 1, lab = multi ? "demand-weighted" : "mean of zones";
    return { arr: w, unit: "€/MWh", label: lab, key: `${region().name} (${lab})` }; }
  const z = region().zones[0];
  return { arr: priceArr(z), unit: priceUnit(z), label: z, key: z };
}
function priceArr(z) { return z === "GB" && S.cur === "GBP" && S.D.price_gbp && S.D.price_gbp.GB ? S.D.price_gbp.GB : S.D.price[z] || []; }
const priceUnit = (z) => (z === "GB" && S.cur === "GBP" ? "£/MWh" : "€/MWh");
function genFor(dates) {
  const g = vdata().gen; const out = {};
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
  const ck = S.region + region().countries.join();
  if (colourCache[ck]) return colourCache[ck];
  const all = borderSeries(S.D.dates); const rank = Object.entries(all).map(([k, v]) => [k, sum(v.map((x) => (x == null ? null : Math.abs(x)))) || 0])
    .sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  const map = {}; rank.forEach((k, i) => (map[k] = i < 7 ? S.meta.slots[i] : null));
  return (colourCache[ck] = map);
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
  zoneControls();
  renderKpis(ctx); renderMix(ctx); renderDaily(ctx); renderMap(ctx); renderFlows(ctx); renderPrice(ctx); renderWeather(ctx);
  renderSources(ctx);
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
/** Zone selector in the cards of a country with several bidding zones. */
function zoneControls() {
  const c = zonalCountry(), z = zsel();
  for (const el of document.querySelectorAll(".zslot")) {
    if (!c) { el.innerHTML = ""; continue; }
    const zs = S.meta.countries[c].zones, opts = [["sum", "All zones · sum"], ["mean", "All zones · mean"], ...zs.map((x) => [x, x])];
    el.innerHTML = `<select class="mini" aria-label="Bidding zone">${opts.map(([v, l]) => `<option value="${v}"${v === z ? " selected" : ""}>${l}</option>`).join("")}</select>`;
  }
}
function renderKpis({ dates, ly, pdates, gen }) {
  const ps = priceSel(), P = ps.arr;
  const price = mean(take(P, dates)), priceP = mean(take(P, pdates)), priceL = mean(take(P, ly));
  const L = vdata().load;
  const dem = mean(take(L, dates)), demL = mean(take(L, ly));
  const genL = genFor(ly);
  const share = (g, ds) => { const tot = sum(totalGen(g, ds)); const r = sum(RENEW.filter((k) => g[k]).map((k) => sum(g[k]))); return tot ? (r / tot) * 100 : null; };
  const res = share(gen, dates), resL = share(genL, ly);
  const bs = borderSeries(dates), bsL = borderSeries(ly);
  let imp = netOver(bs, dates), impL = netOver(bsL, ly);
  if (S.region === "europe") { imp = extNet(dates); impL = extNet(ly); }
  const W = vdata().wx.temp_pw || [];
  const tmp = mean(take(W, dates)), tmpL = mean(take(W, ly)), tmpP = mean(take(W, pdates));
  const demP = mean(take(L, pdates)), resP = share(genFor(pdates), pdates);
  const impP = S.region === "europe" ? extNet(pdates) : netOver(borderSeries(pdates), pdates);
  const items = [
    { l: isGB() ? "Market index price · GB" : `Day-ahead base · ${ps.label}`, v: fmt(price, 1), u: ps.unit, d: [`${delta(price, priceP)} vs prev.`, `${delta(price, priceL)} YoY`] },
    { l: "Demand", v: fmt(dem == null ? null : dem / 24, 1), u: "GW avg", d: [`${delta(dem, demP)} vs prev.`, `${delta(dem, demL)} YoY`] },
    { l: "Renewable share of generation", v: fmt(res, 1), u: "%", d: [`${delta(res, resP, "pp")} vs prev.`, `${delta(res, resL, "pp")} YoY`] },
    (() => { const sg = imp != null && imp < 0 ? -1 : 1, who = sg > 0 ? "Net importer" : "Net exporter", f = (x) => (x == null ? null : sg * gw(x));
      return { l: S.region === "europe" ? `${who} from outside the ${region().countries.length} markets` : `${who} · ${rname()}`, v: fmt(imp == null ? null : Math.abs(imp) / 1000, 2), u: "GW",
        d: [`${delta(f(imp), f(impP), "GW")} vs prev.`, `${delta(f(imp), f(impL), "GW")} YoY`] }; })(),
    { l: "Temperature", v: fmt(tmp, 1), u: "°C", d: [`${delta(tmp, tmpP, "°C")} vs prev.`, `${delta(tmp, tmpL, "°C")} YoY`] },
  ];
  $("kpis").innerHTML = items.map((k) => `<div class="kpi"><button class="kb" title="Copy as PNG" aria-label="Copy ${k.l.replace(/<[^>]+>/g, "").trim()} as PNG">${ICON.copy}</button><div class="l">${k.l}</div><div class="v">${k.v}<small>${k.u}</small></div>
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

/** Technology colour; coal is black, lifted to dark grey on the dark theme so it stays visible. */
const techCol = (k, t) => (k === "Coal" && t.card.toLowerCase() !== "#ffffff" ? "#5b6167" : S.meta.tech_colors[k]);
function renderMix({ t, gen }) {
  $("t-mix").innerHTML = `Generation mix · ${rname()}`;
  const rows = Object.entries(gen).map(([k, s]) => [k, sum(s)]).filter(([, v]) => v != null && v > 0);
  const total = rows.reduce((a, [, v]) => a + v, 0);
  if (!total) { $("h-mix").textContent = ""; return empty("mix", vdata().zonal ? `No zonal generation for ${zsel()} yet (ENTSO-E, filled by the next data run).` : undefined); }
  $("h-mix").textContent = "";
  const c = chart("mix"), W = c.getWidth(), H = c.getHeight();
  // the ring, legend and total grow with the card (expanded view) and the group stays centred
  const k = Math.max(0.8, Math.min(H / 250, W / 360, 3)), f = Math.max(1, Math.min(k, 1.8)), cx = 92 * k + Math.max(0, (W - 184 * k - 155 * f) / 2);
  c.setOption({
    ...base(t), tooltip: { trigger: "item", backgroundColor: t.card, borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
      formatter: (q) => `<b>${q.name}</b><br>${fmt(q.value / 1000, 2)} TWh · ${fmt(q.percent, 1)}%` },
    legend: { selectedMode: false, orient: "vertical", left: cx + 90 * k, top: "middle", icon: "circle", itemWidth: 8 * f, itemHeight: 8 * f, itemGap: 8 * f,
      textStyle: { color: t.ink, fontSize: 11 * f, rich: { p: { color: t.ink2, fontSize: 11 * f, width: 34 * f, align: "right" } } },
      formatter: (n) => { const r = rows.find((x) => x[0] === n); return `${n}  {p|${fmt((r[1] / total) * 100, 1)}%}`; } },
    series: [{ type: "pie", radius: [58 * k, 88 * k], center: [cx, "50%"], avoidLabelOverlap: true, label: { show: false },
      itemStyle: { borderColor: t.card, borderWidth: 2, borderRadius: 3 }, emphasis: { scale: false },
      data: rows.sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ name: k, value: v, itemStyle: { color: techCol(k, t) } })) }],
    title: { text: `${fmt(total / 1000, 1)}`, subtext: "TWh", left: cx, top: "center", textAlign: "center", itemGap: 2 * k,
      textStyle: { color: t.ink, fontSize: 18 * k, fontWeight: 600, fontFamily: font }, subtextStyle: { color: t.ink2, fontSize: 11 * f } },
  }, true);
}

/** Click a technology (legend or bar) to move it to the base of each bar with its daily share,
    the others fade and each bar shows its total; click it again to reset. */
function renderDaily({ t, labels, gen, dates }) {
  let techs = Object.keys(gen).filter((k) => has(gen[k]));
  if (!techs.length) return empty("daily", vdata().zonal ? `No zonal generation for ${zsel()} yet (ENTSO-E, filled by the next data run).` : undefined);
  const f = techs.includes(S.focus) ? S.focus : null;
  if (f) techs = [f, ...techs.filter((k) => k !== f)];
  const tot = dates.map((_, i) => sum(techs.map((k) => gen[k][i])));
  const c = chart("daily");
  $("h-daily").textContent = ""; $("t-daily").innerHTML = `Daily generation mix · ${rname()}`;
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", top: 0, itemGap: 8, textStyle: { color: t.ink, fontSize: 10 },
      data: Object.keys(S.meta.tech_colors).filter((k) => techs.includes(k)), selected: Object.fromEntries(techs.map((k) => [k, true])),
      inactiveColor: t.ink3 }),
    grid: { left: 40, right: 8, top: f ? 92 : 70, bottom: 24 },
    xAxis: axisX(t, labels), yAxis: axisY(t, "GWh"),
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : fmt(v, 0) + " GWh") },
    series: [
      ...techs.map((k) => ({ name: k, type: "bar", stack: "g", barCategoryGap: "22%", barMaxWidth: 90, data: gen[k],
        itemStyle: { color: techCol(k, t), borderColor: t.card, borderWidth: 1, opacity: f && k !== f ? 0.28 : 1 },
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
/** Where the straight line between two countries' anchors leaves the selected market: the last
    crossing of its outline (coast for sea cables). Falls back to the midpoint. */
const AT_BORDER = new Set(["es", "iberia", "pt", "ch", "be", "at", "pl", "lv", "ee"]);
function borderPoint(a, b, R) {
  const A = ANCHORS[a], B = ANCHORS[b], inA = R.has(a), inB = R.has(b);
  if (inA === inB) return [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  const [P, Q] = inA ? [A, B] : [B, A];  // from inside the market to outside
  let best = null;
  for (const f of GEO.features) {
    if (!R.has(featCountry(f.properties.name))) continue;
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) for (const ring of poly) for (let i = 0; i < ring.length - 1; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
      const d = (Q[0] - P[0]) * (y2 - y1) - (Q[1] - P[1]) * (x2 - x1); if (!d) continue;
      const tt = ((x1 - P[0]) * (y2 - y1) - (y1 - P[1]) * (x2 - x1)) / d, uu = ((x1 - P[0]) * (Q[1] - P[1]) - (y1 - P[1]) * (Q[0] - P[0])) / d;
      if (tt > 0 && tt < 1 && uu >= 0 && uu <= 1 && (best == null || tt > best)) best = tt;
    }
  }
  if (best == null) return [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  return [P[0] + (Q[0] - P[0]) * best, P[1] + (Q[1] - P[1]) * best];
}
/** Arrow of fixed size (px) at a border: outline in the flow direction, filled from the tail by the
    mean utilisation (over 100% fills it all), with a "GW · % used" label beside it. */
const arrowLabel = (v, pct) => `${fmt(v / 1000, 1)} GW${pct >= 0 ? ` · ${fmt(pct, 0)}% used` : pct === -2 ? " · flow-based¹" : ""}`;
function arrowShape(api, t) {
  const [cx, cy] = api.coord([api.value(0), api.value(1)]);
  const [ax, ay] = api.coord([api.value(0) + api.value(2) * 10, api.value(1) + api.value(3) * 10]);
  let ux = ax - cx, uy = ay - cy; const n = Math.hypot(ux, uy) || 1; ux /= n; uy /= n; const vx = -uy, vy = ux;
  const Lt = 54, hl = 18, sw = 13, hw = 28, tail = [cx - ux * Lt / 2, cy - uy * Lt / 2];
  const P = (s, w) => [tail[0] + ux * s + vx * w, tail[1] + uy * s + vy * w];
  const outline = [P(0, -sw / 2), P(Lt - hl, -sw / 2), P(Lt - hl, -hw / 2), P(Lt, 0), P(Lt - hl, hw / 2), P(Lt - hl, sw / 2), P(0, sw / 2)];
  const pct = api.value(5), f = Math.max(0, Math.min(1, pct / 100)) * Lt, kids = [];
  kids.push({ type: "polygon", shape: { points: outline }, style: { fill: t.card, stroke: t.ink, lineWidth: 1.6, lineJoin: "round" } });
  if (pct > 0) {
    let fill;
    if (f <= Lt - hl) fill = [P(0, -sw / 2), P(f, -sw / 2), P(f, sw / 2), P(0, sw / 2)];
    else { const w = (hw / 2) * (Lt - f) / hl; fill = [P(0, -sw / 2), P(Lt - hl, -sw / 2), P(Lt - hl, -hw / 2), P(f, -w), P(f, w), P(Lt - hl, hw / 2), P(Lt - hl, sw / 2), P(0, sw / 2)]; }
    kids.push({ type: "polygon", shape: { points: fill }, style: { fill: t.ink }, silent: true });
  }
  if (api.value(6)) {
    // label on the outer end of the arrow (away from the market), so labels fan out instead of piling up
    const o = api.value(7), ox = ux * o, oy = uy * o, lx = cx + ox * (Lt / 2 + 6), ly = cy + oy * (Lt / 2 + 6);
    const align = ox > 0.35 ? "left" : ox < -0.35 ? "right" : "center", va = align !== "center" ? "middle" : oy > 0 ? "top" : "bottom";
    const txt = arrowLabel(api.value(4), pct);
    kids.push({ type: "text", x: lx + api.value(9), y: ly + api.value(8), silent: true, style: { text: txt, fill: t.card, backgroundColor: t.ink, padding: [3, 6], borderRadius: 4,
      font: `600 10px ${font}`, align, verticalAlign: va } });
  }
  return { type: "group", children: kids };
}
function renderMap({ t, dates, p }) {
  const isEu = S.region === "europe", R = new Set(region().countries), tracked = Object.keys(S.meta.countries);
  const prices = {}; for (const c of tracked) prices[c] = mean(take(S.D.cprice[c] || [], dates));
  // countries of the view that have several zones show each zone instead of the country average
  const zonal = new Set(isEu ? [] : region().countries.filter((c) => S.meta.countries[c].zones.length > 1));
  for (const c of zonal) for (const z of S.meta.countries[c].zones) prices[z] = mean(take(S.D.price[z] || [], dates));
  const plain = p.label.replace(" · in progress", "");
  $("t-map").innerHTML = isEu ? "Mean price by market" : `Interconnections · ${rname()}`;
  $("h-map").textContent = isEu ? `Mean day-ahead price ${plain}, €/MWh · * ${GB_NOTE}`
    : `Mean flow ${plain} · arrow = direction, filled share = mean utilisation of the interconnection · pills = mean price, €/MWh (* ${GB_NOTE})`;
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
  const frame = frameFor(lines, c.getWidth(), c.getHeight()), fw = frame[1][0] - frame[0][0];
  // each border gets a short straight arrow centred between the two countries, pointing the way the
  // power flows; its width follows the flow, its label gives GW and mean utilisation
  // one arrow per border, same size for all, centred where the line between the two countries
  // leaves the market; its inside fills with the mean utilisation, the label gives GW and % used
  const fr = frameFor(lines, c.getWidth(), c.getHeight()), kmPerPx = (fr[1][0] - fr[0][0]) / c.getWidth(), minD = 84 * kmPerPx;
  // small markets keep the arrows on the border; elsewhere each arrow moves into the neighbouring
  // country, between its centre and the border, pointing at the selected market
  const inside = !AT_BORDER.has(S.region);
  for (const l of lines) {
    const [x1, y1] = ANCHORS[l.from], [x2, y2] = ANCHORS[l.to], n = Math.hypot(x2 - x1, y2 - y1) || 1;
    l.c = borderPoint(l.a, l.b, R); l.u = [(x2 - x1) / n, (y2 - y1) / n]; l.ut = utilisation(l.k, dates);
    if (inside && R.has(l.a) !== R.has(l.b)) {
      const P = ANCHORS[R.has(l.a) ? l.b : l.a], dx = l.c[0] - P[0], dy = l.c[1] - P[1], d = Math.hypot(dx, dy);
      if (d > 0) { const s = Math.min(d, Math.max(0.45 * d, 80 * kmPerPx)) / d; l.c = [P[0] + dx * s, P[1] + dy * s]; }
    }
  }
  for (let it = 0; it < 60; it++) {  // push apart arrows closer than ~84 px
    let moved = false;
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i], B = lines[j]; let dx = A.c[0] - B.c[0], dy = A.c[1] - B.c[1], d = Math.hypot(dx, dy);
      if (d >= minD) continue;
      if (d < 1e-6) { dx = -A.u[1]; dy = A.u[0]; d = 1; }
      const push = (minD - d) / 2 + 0.5; dx /= d; dy /= d;
      A.c = [A.c[0] + dx * push, A.c[1] + dy * push]; B.c = [B.c[0] - dx * push, B.c[1] - dy * push]; moved = true;
    }
    if (!moved) break;
  }
  { // arrows step off the price pills
    const pk = [...tracked.filter((c) => !zonal.has(c)), ...[...zonal].flatMap((c) => S.meta.countries[c].zones)].filter((n) => ANCHORS[n] && prices[n] != null).map((n) => ANCHORS[n]);
    const rx = 58 * kmPerPx, ry = 30 * kmPerPx;
    for (const l of lines) for (const P of pk) {
      const dx = l.c[0] - P[0], dy = l.c[1] - P[1];
      if (Math.abs(dx) < rx && Math.abs(dy) < ry) l.c = [l.c[0], P[1] + (dy > 0 ? ry : -ry)];  // move it above or below the pill
    }
  }
  const labelled = new Set([...lines].sort((x, y) => y.v - x.v).filter((l) => l.v >= 50).slice(0, 16).map((l) => l.k));
  // label boxes in screen px (same placement rule as arrowShape); overlapping ones are pushed apart
  const boxes = lines.map((l) => {
    if (!labelled.has(l.k)) return null;
    const pct = l.ut ? (l.ut.fb ? -2 : l.ut.pct) : -1, o = R.has(l.from) ? 1 : -1, ox = l.u[0] * o, oy = -l.u[1] * o;
    const x = l.c[0] / kmPerPx + ox * 33, y = -l.c[1] / kmPerPx + oy * 33, w = arrowLabel(l.v, pct).length * 5.9 + 12, h = 17;
    const align = ox > 0.35 ? "left" : ox < -0.35 ? "right" : "center", va = align !== "center" ? "middle" : oy > 0 ? "top" : "bottom";
    const x0 = align === "left" ? x : align === "right" ? x - w : x - w / 2, y0 = va === "top" ? y : va === "bottom" ? y - h : y - h / 2;
    return { x0, y0, w, h, dx: 0, dy: 0 };
  });
  const pillAt = [...tracked.filter((c) => !zonal.has(c)), ...[...zonal].flatMap((c) => S.meta.countries[c].zones)]
    .filter((n) => ANCHORS[n] && prices[n] != null).map((n) => [ANCHORS[n][0] / kmPerPx, -ANCHORS[n][1] / kmPerPx, 30, 10]);
  const obst = [...lines.map((l) => [l.c[0] / kmPerPx, -l.c[1] / kmPerPx, 20, 20]), ...pillAt];
  for (let it = 0; it < 80; it++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const A = boxes[i], B = boxes[j]; if (!A || !B) continue;
      const ax = A.x0 + A.dx, ay = A.y0 + A.dy, bx = B.x0 + B.dx, by = B.y0 + B.dy;
      const ovx = Math.min(ax + A.w, bx + B.w) - Math.max(ax, bx) + 3, ovy = Math.min(ay + A.h, by + B.h) - Math.max(ay, by) + 3;
      if (ovx <= 0 || ovy <= 0) continue;
      moved = true;
      if (ovy <= ovx) { const s = (ay + A.h / 2 <= by + B.h / 2 ? -1 : 1) * ovy / 2; A.dy += s; B.dy -= s; }
      else { const s = (ax + A.w / 2 <= bx + B.w / 2 ? -1 : 1) * ovx / 2; A.dx += s; B.dx -= s; }
    }
    // labels also step off other arrows and the price pills (those stay put)
    for (let i = 0; i < boxes.length; i++) for (let j = 0; j < obst.length; j++) {
      const A = boxes[i]; if (!A || i === j) continue;
      const [cx, cy, hw, hh] = obst[j], ax = A.x0 + A.dx, ay = A.y0 + A.dy;
      const ovx = Math.min(ax + A.w, cx + hw) - Math.max(ax, cx - hw) + 2, ovy = Math.min(ay + A.h, cy + hh) - Math.max(ay, cy - hh) + 2;
      if (ovx <= 0 || ovy <= 0) continue;
      moved = true;
      if (ovy <= ovx) A.dy += (ay + A.h / 2 <= cy ? -1 : 1) * ovy; else A.dx += (ax + A.w / 2 <= cx ? -1 : 1) * ovx;
    }
    if (!moved) break;
  }
  const arrowData = lines.map((l, i) => ({ name: `${cname(l.from)} → ${cname(l.to)}`, value: [l.c[0], l.c[1], l.u[0], l.u[1], l.v, l.ut ? (l.ut.fb ? -2 : l.ut.pct) : -1, labelled.has(l.k) ? 1 : 0, R.has(l.from) ? 1 : -1, boxes[i] ? boxes[i].dy : 0, boxes[i] ? boxes[i].dx : 0], ut: l.ut }));
  // countries: selected market in crest red, the other tracked markets lighter, the rest neutral
  const regions = GEO.features.map((f) => f.properties.name).filter((n) => featCountry(n)).map((n) => {
    const fc = featCountry(n), on = isEu ? !!(picked() && R.has(fc)) : R.has(fc), zOn = zsel() && zsel() !== "sum" && zsel() !== "mean" && n === zsel();
    return { name: n, itemStyle: { areaColor: on ? t.red : t.redSoft, borderColor: zOn ? t.ink : t.landEdge, borderWidth: zOn ? 2.2 : zonal.has(fc) ? 1.2 : 0.8 },
      emphasis: { itemStyle: { areaColor: t.red }, label: { show: false } } };
  });
  const pillNames = [...tracked.filter((c) => !zonal.has(c)), ...[...zonal].flatMap((c) => S.meta.countries[c].zones)];
  const pills = pillNames.filter((n) => ANCHORS[n] && prices[n] != null).map((n) => ({ name: n, value: ANCHORS[n] }));
  const W = c.getWidth(), H = c.getHeight();
  c.setOption({
    ...base(t),
    tooltip: { trigger: "item", backgroundColor: t.card, borderColor: t.line, textStyle: { color: t.ink, fontSize: 12 },
      formatter: (q) => {
        if (q.seriesType === "custom") { const u = q.data.ut; q.value = q.data.value[4];
          return `<b>${q.name}</b><br>mean ${fmt(q.value / 1000, 2)} GW` + (!u ? "" : u.fb
            ? `<br><span style="color:${t.ink2}">meshed AC border: capacity is set hour by hour by flow-based coupling, no fixed border capacity</span>`
            : `<br>utilisation ${fmt(u.pct, 0)}% of ${fmt(u.cap / 1000, 1)} GW <span style="color:${t.ink2}">(${u.src})</span>`); }
        const cc = featCountry(q.name);
        if (!cc) return cname(q.name);
        const isZone = q.name !== cc && q.name !== "LU", key = zonal.has(cc) && isZone ? q.name : cc;
        const zs = S.meta.countries[cc].zones, sub = isZone && zonal.has(cc) ? `zone ${q.name}` : zs.length > 1 ? `average of ${zs.join(", ")}` : cc === "GB" ? "market index" : zs[0];
        return `<b>${cname(cc)}</b> · ${sub}<br>${prices[key] == null ? "no price" : fmt(prices[key], 1) + " €/MWh"}${viewOf(cc) !== S.region ? "<br><span style='color:" + t.ink2 + "'>click to open</span>" : ""}`;
      } },
    geo: { map: "europe", roam: false, aspectScale: 1, boundingCoords: frameFor(lines, W, H), top: 4, bottom: 4, left: 4, right: 4,
      itemStyle: { areaColor: t.land, borderColor: t.landEdge, borderWidth: 0.8 }, emphasis: { disabled: false, itemStyle: { areaColor: t.land }, label: { show: false } },
      select: { disabled: true }, regions, tooltip: { show: true } },
    series: [
      { type: "custom", coordinateSystem: "geo", zlevel: 4, data: arrowData, renderItem: (params, api) => arrowShape(api, t) },
      { type: "scatter", coordinateSystem: "geo", zlevel: 3, symbolSize: 1, itemStyle: { color: "transparent" }, data: pills,
        label: { show: true, position: "inside", color: t.ink, formatter: (q) => `{c|${q.name}${q.name === "GB" ? "*" : ""}} {v|${fmt(prices[q.name], 0)}}`,
          backgroundColor: t.card, borderColor: t.line, borderWidth: 0.5, borderRadius: 4, padding: [3, 6],
          rich: { c: { fontSize: 10, color: t.ink2, fontWeight: 500 }, v: { fontSize: isEu ? 13 : 11, fontWeight: 600, color: t.ink } } } },
    ],
  }, true);
  c.off("click");
  c.on("click", (q) => { const rk = viewOf(featCountry(q.name)); if (rk && rk !== S.region) { setRegion(rk); render(); } });
}

/** Europe view: daily price of every country (mean of its zones). Click markets in the legend or
    on the chart to highlight them (up to 8) with daily labels; with two or more a table compares them. */
function renderMarketPrices({ t, dates, labels, pdates }) {
  $("t-flows").textContent = "Daily price by market (€/MWh)";
  $("fsum").innerHTML = "";
  const cs = Object.keys(S.meta.countries).filter((c) => has(take(S.D.cprice[c] || [], dates)));
  S.mk = (S.mk || []).filter((c) => cs.includes(c));
  $("h-flows").textContent = `Day-ahead prices${!S.mk.length || S.mk.includes("GB") ? ` · ${GB_NOTE}` : ""}`;
  if (!cs.length) { $("cmp").innerHTML = ""; return empty("flows"); }
  const col = (c) => (S.mk.includes(c) ? pick(S.mk.indexOf(c)) : t.ink3);
  const showLab = S.labels !== false && dates.length <= 62;
  $("allBtn").hidden = true; $("lblBtn").hidden = false; $("lblBtn").setAttribute("aria-pressed", String(S.labels !== false));
  const c = chart("flows");
  const ordered = [...cs.filter((x) => !S.mk.includes(x)), ...S.mk];  // highlighted lines drawn last, on top
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", itemGap: 8, icon: "roundRect", itemHeight: 3, itemWidth: 12, data: cs,
      selected: Object.fromEntries(cs.map((x) => [x, true])), textStyle: { color: t.ink, fontSize: 10 } }),
    grid: { left: 40, right: 8, top: 56, bottom: 22 }, xAxis: axisX(t, labels), yAxis: { ...axisY(t, ""), scale: true },
    tooltip: { ...base(t).tooltip, order: "valueDesc", valueFormatter: (v) => (v == null ? "–" : fmt(v, 1) + " €/MWh") },
    series: ordered.map((cc) => { const on = S.mk.includes(cc), dim = S.mk.length && !on;
      return { name: cc, type: "line", data: dim ? [] : take(S.D.cprice[cc], dates), symbol: on || dates.length === 1 ? "circle" : "none", symbolSize: 4, z: on ? 5 : 2,
        lineStyle: { color: col(cc), width: on ? 2.2 : 1.2, opacity: dim ? 0.35 : 0.9 }, itemStyle: { color: col(cc) },
        label: { show: on && showLab, position: "top", fontSize: 9, color: col(cc), fontWeight: 600, formatter: (q) => (q.value == null ? "" : fmt(q.value, 0)) },
        emphasis: { disabled: true } }; }),
  }, true);
  const toggle = (name) => { if (!S.meta.countries[name]) return;
    S.mk = S.mk.includes(name) ? S.mk.filter((x) => x !== name) : S.mk.length < 8 ? [...S.mk, name] : S.mk;
    render(); };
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
    return `<tr><th scope="row"><i style="background:${pick(S.mk.indexOf(cc))}"></i>${cname(cc)} ${flag(cc)}<small>${zs.length > 1 ? "avg " + zs.join(", ") : cc === "GB" ? "market index" : zs[0]}</small></th>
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
  borderTable(dates);
  $("t-flows").innerHTML = `Imports and exports by border · ${rname()}`;
  $("h-flows").textContent = "Daily mean (GW) | Positive = Imports | Negative = Exports · click a border to show only that one";
  $("allBtn").hidden = true;
  if (!keys.length) { flowSummary(bs); return empty("flows"); }
  const named = keys.filter((k) => col[k]).sort((a, b) => S.meta.slots.indexOf(col[a]) - S.meta.slots.indexOf(col[b]));
  const rest = keys.filter((k) => !col[k]);
  const series = named.map((k) => ({ name: cname(k), keys: [k], data: bs[k].map((v) => (v == null ? null : v / 1000)), color: col[k] }));
  if (rest.length) series.push({ name: "Other", keys: rest, color: OTHER_GREY, data: dates.map((_, i) => { const v = sum(rest.map((k) => bs[k][i])); return v == null ? null : v / 1000; }) });
  const net = dates.map((_, i) => sum(series.map((s) => s.data[i])));
  // border filter: null = all borders; the period totals above the chart follow it
  const only = series.find((s) => s.name === S.border) || null, on = (n) => !only || n === only.name;
  $("allBtn").hidden = !only;
  flowSummary(only ? Object.fromEntries(only.keys.map((k) => [k, bs[k]])) : bs, only && only.name);
  const c = chart("flows");
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", itemGap: 10, inactiveColor: t.ink3,
      selected: Object.fromEntries([...series.map((s) => [s.name, on(s.name)]), ["Net", !only]]) }),
    grid: { left: 40, right: 8, top: 30, bottom: 22 }, xAxis: axisX(t, labels), yAxis: axisY(t, ""),
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : `${v > 0 ? "+" : ""}${fmt(v, 2)} GW`) },
    series: [
      ...series.map((s) => ({ name: s.name, type: "bar", stack: "f", stackStrategy: "samesign", data: s.data, barCategoryGap: "24%", barMaxWidth: 90,
        itemStyle: { color: s.color, borderColor: t.card, borderWidth: 1 }, emphasis: { focus: "series" } })),
      { name: "Net", type: "line", data: net, symbol: "circle", symbolSize: 4, lineStyle: { color: t.ink, width: 1.5 }, itemStyle: { color: t.ink }, z: 5 },
    ],
  }, true);
  const toggle = (name) => { S.border = name === "Net" || name === S.border ? null : name; renderFlows(ctx); };
  c.off("legendselectchanged"); c.off("click");
  c.on("legendselectchanged", (e) => toggle(e.name));
  c.on("click", (e) => { if (e.componentType === "series" && e.seriesName !== "Net") toggle(e.seriesName); });
}

/** Capacity (MW) of a country border in the direction a->b on day index i: ENTSO-E day-ahead NTC
    where published, otherwise the approximate nominal capacity from config. */
function capOf(a, b, i) {
  const n = S.D.ntc && S.D.ntc[`${a}>${b}`];
  if (n && i != null && n[i] != null && n[i] > 0) return { mw: n[i], src: "ENTSO-E NTC" };
  const v = (S.meta.capacity_ntc || {})[`${a}>${b}`];
  return v ? { mw: v, src: "2024 NTC, ENTSO-E outlooks via Ember" } : null;
}
/** Mean utilisation of pair "a-b" over the dates: mean of |daily net flow| / capacity in the flow's direction. */
function utilisation(k, dates) {
  const [a, b] = k.split("-"), arr = S.D.flows[k] || []; const u = []; let src = null, capSum = 0;
  if ((S.meta.no_utilisation || []).includes(k)) return { fb: true };
  for (const d of dates) { const i = S.idx.get(d); if (i == null || arr[i] == null) continue;
    const f = arr[i], c = f >= 0 ? capOf(a, b, i) : capOf(b, a, i); if (!c) continue;
    u.push(Math.abs(f) / c.mw); src = src && src !== c.src ? "mixed" : c.src; capSum += c.mw; }
  // a daily mean cannot exceed a controllable link's rating: small excesses are NTC below the cable rating
  return u.length ? { pct: Math.min(100, mean(u) * 100), raw: mean(u) * 100, src, cap: capSum / u.length } : null;
}
/** Pair key for two countries, as stored in the flows data. */
const pairKey = (x, y) => (S.D.flows[`${x}-${y}`] ? `${x}-${y}` : S.D.flows[`${y}-${x}`] ? `${y}-${x}` : null);

/** One row per border of the selected market: period imports, exports and net (GWh), mean flow
    and the number of days it imported. Each border-day counts by its daily net flow. */
function borderTable(dates) {
  const bs = borderSeries(dates), rows = [];
  for (const [p, arr] of Object.entries(bs)) {
    const v = arr.filter((x) => x != null); if (!v.length) continue;
    const imp = v.filter((x) => x > 0).reduce((a, x) => a + x, 0) * 24 / 1000, exp = Math.abs(v.filter((x) => x < 0).reduce((a, x) => a + x, 0)) * 24 / 1000;
    const R0 = region().countries[0], k = region().countries.length === 1 ? pairKey(R0, p) : null, ut = k ? utilisation(k, dates) : null;
    rows.push({ p, imp, exp, net: imp - exp, avg: mean(v) / 1000, days: v.filter((x) => x > 0).length, n: v.length, ut });
  }
  if (!rows.length) { $("cmp").innerHTML = ""; return; }
  rows.sort((a, b) => Math.abs(b.imp + b.exp) - Math.abs(a.imp + a.exp));
  const T = rows.reduce((a, r) => ({ imp: a.imp + r.imp, exp: a.exp + r.exp, net: a.net + r.net, avg: a.avg + r.avg }), { imp: 0, exp: 0, net: 0, avg: 0 });
  const sg = (x, nd) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${fmt(Math.abs(x), nd)}`;
  const fl = (c) => (/^[A-Z]{2}$/.test(c) ? " " + flag(c) : "");
  $("cmp").innerHTML = `<table><thead><tr><th>Border</th><th>Imports, GWh</th><th>Exports, GWh</th><th>Net, GWh</th><th>Mean, GW</th><th>Utilisation</th><th>Import days</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><th scope="row">${cname(r.p)}${fl(r.p)}</th><td>${fmt(r.imp, 0)}</td><td>${fmt(r.exp, 0)}</td><td>${sg(r.net, 0)}</td><td>${sg(r.avg, 2)}</td><td title="${r.ut ? (r.ut.fb ? "meshed AC border, flow-based: no fixed border capacity" : r.ut.src + ", " + fmt(r.ut.cap / 1000, 1) + " GW") : "no capacity figure"}">${r.ut ? (r.ut.fb ? "FB<sup>1</sup>" : fmt(r.ut.pct, 0) + "%") : "–"}</td><td>${r.days} / ${r.n}</td></tr>`).join("") +
    `</tbody><tfoot><tr><th scope="row">Total</th><td>${fmt(T.imp, 0)}</td><td>${fmt(T.exp, 0)}</td><td>${sg(T.net, 0)}</td><td>${sg(T.avg, 2)}</td><td></td><td></td></tr></tfoot></table>
    ${rows.some((r) => r.ut && r.ut.fb) ? `<p class="hint"><sup>1</sup> Flow-based: on meshed AC borders (Core, Nordic, Switzerland) the market coupling sets capacity hour by hour and physical flows can exceed the NTC, so no utilisation is shown.</p>` : ""}`;
}
/** Period totals of the physical flows shown (partner -> daily MW, + = import), for all the outer
    borders or the one selected. Each border-day counts as import or export by its daily net flow. */
function flowSummary(bs, name) {
  let imp = 0, exp = 0, n = 0;
  const days = range(S.period.start, S.period.end).length;
  for (const arr of Object.values(bs)) arr.forEach((x) => { if (x == null) return; n++; const v = x * 24 / 1000; if (v > 0) imp += v; else exp -= v; });
  if (!n) { $("fsum").innerHTML = ""; return; }
  const twh = (v) => (v >= 1000 ? `${fmt(v / 1000, 2)} <small>TWh</small>` : `${fmt(v, 0)} <small>GWh</small>`);
  const net = imp - exp, w = name ? ` · ${name}` : "";
  $("fsum").innerHTML = [[`Imports${w}`, twh(imp), `${fmt(imp / days / 24, 2)} GW avg`], [`Exports${w}`, twh(exp), `${fmt(exp / days / 24, 2)} GW avg`],
    [`Net${w}`, `${net >= 0 ? "+" : "−"}${twh(Math.abs(net))}`, net >= 0 ? "net importer" : "net exporter"]]
    .map(([l, v, d]) => `<div><span class="l">${l}</span><span class="v">${v}</span><span class="d">${d}</span></div>`).join("");
}
function renderPrice({ t, dates, ly, ly2, labels, p }) {
  const ps = priceSel(), P = ps.arr, unit = ps.unit;
  $("cur").hidden = !isGB() || !(S.D.price_gbp && S.D.price_gbp.GB);
  for (const b of $("cur").children) b.setAttribute("aria-pressed", String(b.dataset.c === S.cur));
  $("t-price").innerHTML = `${isGB() ? "Market index price" : "Day-ahead price"} (${unit}) · ${rname()}`;
  $("h-price").textContent = isGB() ? "Short-term trades close to delivery, not the day-ahead auction" : region().countries.includes("GB") ? `Demand-weighted average · ${GB_NOTE}` : "";
  const cur = take(P, dates), a = take(P, ly), b = take(P, ly2);
  if (!has(cur) && !has(a)) return empty("price");
  const y = +p.start.slice(0, 4);
  const dot = dates.length === 1 ? "circle" : "none";  // one day has no line to draw
  const c = chart("price");
  c.setOption({
    ...base(t), legend: legend(t, { left: 0, right: "auto", data: [String(y), String(y - 1), String(y - 2)] }),
    grid: { left: 40, right: 8, top: 30, bottom: 22 }, xAxis: axisX(t, labels), yAxis: { ...axisY(t, ""), scale: true },
    tooltip: { ...base(t).tooltip, valueFormatter: (v) => (v == null ? "–" : fmt(v, 1) + " " + unit) },
    series: [
      { name: String(y - 2), type: "line", data: b, symbol: dot, symbolSize: 6, lineStyle: { color: t.ink3, width: 1.5, type: [2, 3] }, itemStyle: { color: t.ink3 } },
      { name: String(y - 1), type: "line", data: a, symbol: dot, symbolSize: 6, lineStyle: { color: t.ink2, width: 1.5, type: [6, 4] }, itemStyle: { color: t.ink2 } },
      { name: String(y), type: "line", data: cur, symbol: "circle", symbolSize: 5, showSymbol: dates.length <= 16, lineStyle: { color: t.red, width: 2 },
        itemStyle: { color: t.red, borderColor: t.card, borderWidth: 1 }, z: 5 },
    ],
  }, true);
}

function renderWeather({ t, dates, ly, ly2, labels, p }) {
  const W = vdata().wx;
  $("t-wx").innerHTML = `Weather · ${rname()}`;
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
    if (k === "precip_mm") series.push({ name: String(yy), type: "bar", xAxisIndex: i, yAxisIndex: i, data, barGap: "10%", barCategoryGap: "28%", barMaxWidth: 40,
      itemStyle: { color: look[j].color, borderRadius: [2, 2, 0, 0] }, tooltip: { valueFormatter: vf }, z: 3 - j });
    else series.push({ name: String(yy), type: "line", xAxisIndex: i, yAxisIndex: i, data, symbol: dates.length === 1 ? "circle" : "none", symbolSize: 6, z: 5 - j,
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

/* ---------- sources under each chart ---------- */
const EC = "https://www.energy-charts.info/charts/", ELX = "https://bmrs.elexon.co.uk/", ELX_API = "https://data.elexon.co.uk/bmrs/api/v1/datasets/";
const EIC = { ES: "10YES-REE------0", NO1: "10YNO-1--------2", NO2: "10YNO-2--------T", NO3: "10YNO-3--------J", NO4: "10YNO-4--------9", NO5: "10Y1001A1001A48H",
  SE1: "10Y1001A1001A44P", SE2: "10Y1001A1001A45N", SE3: "10Y1001A1001A46L", SE4: "10Y1001A1001A47J", DK1: "10YDK-1--------W", DK2: "10YDK-2--------M" };
/** ENTSO-E page opened on one or more bidding zones and one day (its generation page rejects longer ranges). */
const entsoe = (path, zones, df) => `https://transparency.entsoe.eu/${path}?appState=` + encodeURIComponent(JSON.stringify({ sa: zones.map((z) => "BZN|" + EIC[z]), st: "BZN", mm: true, ma: false, sp: "HALF", dt: "TABLE", df, tz: "CET" }));
/** Links that open each source on the data behind the chart: same countries, same dates (Energy-Charts
    pages go by month, or by year when the period spans several months). */
function renderSources({ p, dates }) {
  const R = region().countries, eu = S.region === "europe", nextDay = ymd(new Date(parse(p.end).getTime() + 864e5));
  const y0 = +p.start.slice(0, 4), y1 = +p.end.slice(0, 4), month = p.start.slice(0, 7) === p.end.slice(0, 7) ? p.start.slice(5, 7) : null;
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i), short = dates.length <= 31;  // longer raw files are too heavy to open
  const link = (text, url, title) => `<a href="${url.replace(/&/g, "&amp;")}" target="_blank" rel="noopener" title="${title || text}">${text}</a>`;
  // one Energy-Charts link per country (and year)
  const ec = (what, cs, url) => (cs.length ? [`Energy-Charts ${what}: ` + cs.flatMap((c) => years.map((y) => link(years.length > 1 ? `${c} ${y}` : c, EC + url(c, y), `Energy-Charts, ${what}, ${cname(c)} ${y}`))).join(" ")] : []);
  const daily = (page) => (c, y) => `${page}/chart.htm?l=en&c=${c}&interval=day&year=${y}&day=${month ? "m" + month : "y"}`;
  const span = (y) => (month ? `interval=month&year=${y}&month=${month}` : `interval=year&year=${y}`);
  const raw = (set, q, what) => (short ? [link(`${what}, raw data`, `${ELX_API}${set}/stream?${q}`, `Elexon ${what}, raw data for the period`)] : []);

  const price = (cs, gbp) => [...ec("daily prices", cs.filter((c) => c !== "GB"), daily("price_average")),
    ...(cs.includes("GB") ? [link("Elexon market index (GB)", ELX + "market-index-prices"), ...raw("MID", `from=${p.start}T00:00Z&to=${nextDay}T00:00Z`, "GB index"),
      ...(gbp ? [] : [link("ECB EUR/GBP", "https://data.ecb.europa.eu/data/datasets/EXR/EXR.D.GBP.EUR.SP00.A")])] : [])];

  const z = zsel(), zone = z && z !== "sum" && z !== "mean" ? z : null, last = dayLabel(p.end), perType = (zs) => entsoe("generation/actual/perType/generation", zs, [p.end, p.end]);
  const gen = zone ? [link(`ENTSO-E generation by type (${zone}, ${last})`, perType([zone]))] : [
    ...(R.includes("ES") ? [link("Red Eléctrica (ES)", `https://www.ree.es/en/datos/generation/generation-structure?start_date=${p.start}T00:00&end_date=${p.end}T23:59&time_trunc=day&systemElectric=nacional`)] : []),
    ...ec("daily generation", R.filter((c) => c !== "GB" && c !== "ES"), daily("energy")),
    ...(R.includes("DK") ? [link(`ENTSO-E (DK, fills gaps, ${last})`, perType(["DK1", "DK2"]))] : []),
    ...(R.includes("GB") ? [link("Elexon generation by fuel (GB)", ELX + "generation-by-fuel-type"), ...raw("FUELHH", `settlementDateFrom=${p.start}&settlementDateTo=${p.end}`, "GB fuel mix")] : [])];

  let flows = [];
  if (!eu) {
    const inR = new Set(R), pairs = Object.keys(S.D.flows).filter((k) => k.split("-").some((c) => inR.has(c)));
    const cap = new Set(pairs.map((k) => utilisation(k, dates)).filter((u) => u && u.src).map((u) => u.src));
    const rest = R.filter((c) => c !== "GB");
    flows = [...ec("physical flows", rest, (c, y) => `power/chart.htm?l=en&c=${c}&${span(y)}&source=cbpf_saldo&stacking=stacked_absolute`),
      ...(pairs.some((k) => k.startsWith("GB-")) ? [link("Elexon interconnectors (GB)", ELX + "interconnector-flows"), ...raw("FUELHH", `settlementDateFrom=${p.start}&settlementDateTo=${p.end}`
        + ["INTFR", "INTIFA2", "INTELEC", "INTNED", "INTNEM", "INTNSL", "INTVKL", "INTIRL", "INTEW", "INTGRNL"].map((f) => "&fuelType=" + f).join(""), "GB interconnectors")] : []),
      ...(inR.has("ES") ? [link("Red Eléctrica (Morocco)", `https://apidatos.ree.es/en/datos/intercambios/marruecos-frontera-programado?start_date=${p.start}T00:00&end_date=${p.end}T23:59&time_trunc=day`)] : []),
      ...([...cap].some((s) => s === "mixed" || s === "ENTSO-E NTC") ? [link(`ENTSO-E day-ahead capacity (ES, ${last})`, entsoe("transmission/forecast/dayAhead", ["ES"], p.end))] : []),
      ...([...cap].some((s) => s === "mixed" || s.includes("Ember")) ? [link("Ember capacity 2024 (CC BY 4.0)", "https://ember-energy.org/data/europe-electricity-interconnection-data/")] : [])];
  }
  const map = years.map((y) => link(`Energy-Charts price map${years.length > 1 ? " " + y : ""}`, `${EC}price_average_map/chart.htm?l=en&c=EU&${span(y)}`));
  const wx = R.map((c) => { const xy = S.meta.countries[c].cities || [];
    return link(c, `https://open-meteo.com/en/docs/historical-weather-api?latitude=${xy.map((v) => v[0]).join(",")}&longitude=${xy.map((v) => v[1]).join(",")}&start_date=${p.start}&end_date=${p.end}`
      + "&hourly=&daily=temperature_2m_mean,precipitation_sum,wind_speed_10m_mean&wind_speed_unit=ms&timezone=Europe%2FBerlin", `Open-Meteo, cities of ${cname(c)}`); });

  const put = (id, items) => { $("s-" + id).innerHTML = items.length ? "Source: " + items.join(" · ") : ""; };
  put("mix", gen); put("daily", gen);
  put("map", eu ? [...map, ...price(["GB"])] : [...flows, ...map]);
  put("flows", eu ? price(R) : flows);
  put("price", price(R, R.length === 1 && S.cur === "GBP"));
  // the auction prices cannot be republished here, so GB links to the exchanges on the last day shown
  const eve = ymd(new Date(parse(p.end).getTime() - 864e5)), daa = [
    ["EPEX SPOT", "epex-spot", `https://www.epexspot.com/en/market-results?market_area=GB&auction=GB&trading_date=${eve}&delivery_date=${p.end}&underlying_year=&modality=Auction&sub_modality=DayAhead&technology=&data_mode=table&period=&production_period=`],
    ["Nord Pool N2EX", "nord-pool", `https://data.nordpoolgroup.com/auction/n2ex/prices?deliveryDate=${p.end}&currency=GBP&aggregation=DeliveryPeriod&deliveryAreas=UK`]];
  $("gbDaa").hidden = !isGB();
  $("gbDaa").innerHTML = `<span>GB day-ahead auction, ${last}:</span>` + daa.map(([n, f, u]) => `<a href="${u.replace(/&/g, "&amp;")}" target="_blank" rel="noopener" title="${n}: GB day-ahead prices"><img src="img/${f}.png" alt="${n}"></a>`).join("");
  put("wx", ["Open-Meteo: " + wx.join(" ")]);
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
  sheet("Prices", [["Date", ...zones.map((z) => `${z}${z === "GB" ? " market index" : ""} (€/MWh)`), ...(gbp ? ["GB market index (£/MWh)"] : []), ...(wtd ? [`${ps.key} (€/MWh)`] : []),
      `${ps.key} ${y0 - 1} same day (${u})`, `${ps.key} ${y0 - 2} same day (${u})`],
    ...dates.map((d, i) => [D(d), ...zones.map((z) => take(S.D.price[z], [d])[0]), ...(gbp ? [take(S.D.price_gbp.GB, [d])[0]] : []), ...(wtd ? [take(P, [d])[0]] : []),
      take(P, [ly[i]])[0], take(P, [ly2[i]])[0]])],
    [12, ...zones.map(() => 13), ...(gbp ? [13] : []), ...(wtd ? [26] : []), 30, 30]);
  // generation
  const g = genFor(dates), techs = Object.keys(g), L = take(vdata().load, dates);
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
  const W = vdata().wx, w = (k, ds) => take(W[k] || [], ds);
  sheet("Weather", [["Date", "Temperature (°C)", "Precipitation (mm)", "Wind 10 m (m/s)", "Temperature last year (°C)", "Wind last year (m/s)"],
    ...dates.map((d, i) => [D(d), w("temp_pw", [d])[0], w("precip_mm", [d])[0], w("wind_ms", [d])[0], w("temp_pw", [ly[i]])[0], w("wind_ms", [ly[i]])[0]])], [12, 16, 18, 16, 24, 20]);
  const used = [...document.querySelectorAll(".srcs a")].map((a) => [a.closest(".srcs").previousElementSibling.querySelector("h2").textContent.trim(), a.title, a.href]);
  sheet("Sources", [["Chart", "Source", "URL"], ...used, [],
    ["Generation and demand are GWh per day (daily mean MW × 24). Times are CET/CEST calendar days."]], [44, 52, 90]);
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
function readHash() { const h = new URLSearchParams(location.hash.slice(1)); return { region: h.get("region"), period: h.get("period"), from: h.get("from"), to: h.get("to"), mk: h.get("mk") }; }
function writeHash() {
  const p = S.period.custom ? `period=custom&from=${S.period.start}&to=${S.period.end}` : `period=${S.period.id}`;
  const mk = S.region === "europe" ? `&mk=${(S.mk || []).join(",") || "all"}` : "";
  history.replaceState(null, "", `#region=${S.region}&${p}${mk}`);
}

function setRegion(k, keepZone) {
  if (k !== S.region) S.border = null;
  S.region = k;
  for (const b of $("region").children) b.setAttribute("aria-selected", String(b.dataset.k === k));
  const item = $("moreList").querySelector(`[data-k="${k}"]`);
  $("more").innerHTML = item ? `${item.innerHTML}<i aria-hidden="true">▾</i>` : `<span>Others</span><i aria-hidden="true">▾</i>`;
  $("more").classList.toggle("on", !!item);
  const zones = region().zones.filter((z) => S.D.price[z]);
  if (!keepZone || !zones.includes(S.zone)) S.zone = zones[0] || region().zones[0];
}
function setPeriod(id, custom) {
  S.period = custom || periodById(id) || S.periods[0];  // default: the running period, up to today
  const sel = $("period"), opt = sel.querySelector('option[value="custom"]');
  if (S.period.custom) {
    const o = opt || sel.insertBefore(document.createElement("option"), sel.firstChild); o.value = "custom"; o.textContent = S.period.label;
  } else if (opt) opt.remove();
  sel.value = S.period.id;
  $("from").value = S.period.start; $("to").value = S.period.end; $("day").value = S.period.end;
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
function closePops() { for (const k of ["range", "day"]) { $(k + "Pop").hidden = true; $(k + "Btn").setAttribute("aria-expanded", "false"); } }
function applyDay() {
  const d = $("day").value;
  if (!d) return toast("Choose a day");
  applyRange(d, d);
}
function applyRange(a = $("from").value, b = $("to").value) {
  if (!a || !b) return toast("Choose a start and an end date");
  if (a > b) [a, b] = [b, a];
  const clamp = (d) => (d < S.meta.first_date ? S.meta.first_date : d > S.lastFull ? S.lastFull : d);
  setPeriod(null, customPeriod(clamp(a), clamp(b))); closePops(); render();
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
  // KPI boxes are redrawn on each render, so their copy buttons are handled by delegation
  $("kpis").addEventListener("click", (e) => { const b = e.target.closest(".kb"); if (b) copyPng(b.closest(".kpi"), b); });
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
/** A KPI box drawn as PNG: label, value with unit, the two deltas in their colours, and the context line. */
async function kpiPng(box) {
  const t = tok(), scale = 2, w = Math.max(260, box.offsetWidth), h = 118, cs = getComputedStyle(document.documentElement);
  const cv = document.createElement("canvas"); cv.width = w * scale; cv.height = h * scale;
  const g = cv.getContext("2d"); g.scale(scale, scale); g.fillStyle = t.card; g.fillRect(0, 0, w, h); g.textBaseline = "alphabetic";
  g.fillStyle = t.ink2; g.font = `400 12px ${font}`; g.fillText(box.querySelector(".l").textContent.trim(), 18, 26);
  const v = box.querySelector(".v"), unit = v.querySelector("small")?.textContent || "", num = v.textContent.replace(unit, "").trim();
  g.fillStyle = t.ink; g.font = `600 26px ${font}`; g.fillText(num, 18, 60); const nw = g.measureText(num).width;
  g.fillStyle = t.ink2; g.font = `500 13px ${font}`; g.fillText(unit, 18 + nw + 5, 60);
  let x = 18; g.font = `400 12px ${font}`;
  for (const sp of box.querySelectorAll(".d > span")) {
    for (const n of sp.childNodes) {
      const txt = n.textContent; if (!txt) continue;
      const cls = n.nodeType === 1 ? n.className : ""; g.font = `${n.nodeType === 1 && n.tagName === "B" ? 600 : 400} 12px ${font}`;
      g.fillStyle = cls.includes("pos") ? cs.getPropertyValue("--pos").trim() : cls.includes("neg") ? cs.getPropertyValue("--neg").trim() : t.ink2;
      g.fillText(txt, x, 84); x += g.measureText(txt).width;
    }
    x += 14;
  }
  g.fillStyle = t.ink3; g.font = `400 10px ${font}`;
  g.fillText(`${region().name} · ${S.period.label.replace(" · in progress", "")} · BECC Power Monitor`, 18, 106);
  return new Promise((ok) => cv.toBlob(ok, "image/png"));
}
async function copyPng(card, btn) {
  const isKpi = card.classList.contains("kpi"), make = () => (isKpi ? kpiPng(card) : chartPng(card));
  const title = isKpi ? card.querySelector(".l").textContent : card.querySelector("h2")?.textContent;
  const name = `BECC_${(title || "chart").trim().replace(/[^A-Za-z0-9]+/g, "_")}_${S.region}_${S.period.id}.png`;
  const flash = (ok, msg) => { btn.innerHTML = ok ? ICON.done : ICON.copy; toast(msg); setTimeout(() => (btn.innerHTML = ICON.copy), 1500); };
  try {
    // passing the promise keeps the click's permission while the image is drawn (Safari needs this)
    await navigator.clipboard.write([new ClipboardItem({ "image/png": make() })]);
    flash(true, "Chart copied as PNG");
  } catch (e) {
    try {  // no clipboard access: save the file instead
      const blob = await make();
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
  S.mk = h.mk === "all" ? [] : h.mk ? h.mk.split(",").filter((c) => meta.countries[c]).slice(0, 8) : ["ES", "FR", "DE", "GB"];
  setRegion(meta.regions[h.region] ? h.region : "europe");
  if (h.period === "custom" && /^\d{4}-\d\d-\d\d$/.test(h.from || "") && /^\d{4}-\d\d-\d\d$/.test(h.to || "") && h.from <= h.to)
    setPeriod(null, customPeriod(h.from < meta.first_date ? meta.first_date : h.from, h.to > lastFull ? lastFull : h.to));
  else setPeriod(h.period);
  $("region").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setRegion(b.dataset.k); render(); } });
  $("period").addEventListener("change", (e) => { if (e.target.value !== "custom") { setPeriod(e.target.value); render(); } });
  $("prev").addEventListener("click", () => stepPeriod(-1));
  $("next").addEventListener("click", () => stepPeriod(1));
  for (const [id, go] of [["from", applyRange], ["to", applyRange], ["day", applyDay]]) { $(id).min = meta.first_date; $(id).max = lastFull; $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }); }
  $("applyRange").addEventListener("click", () => applyRange());
  $("applyDay").addEventListener("click", applyDay);
  for (const [k, first] of [["range", "from"], ["day", "day"]]) $(k + "Btn").addEventListener("click", () => {
    const open = $(k + "Pop").hidden; closePops();
    if (open) { $(k + "Pop").hidden = false; $(k + "Btn").setAttribute("aria-expanded", "true"); $(first).focus(); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".range")) closePops(); });
  $("allBtn").addEventListener("click", () => { S.border = null; render(); });
  $("cur").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { S.cur = b.dataset.c; render(); } });
  $("download").addEventListener("click", download);
  $("lblBtn").addEventListener("click", () => { S.labels = S.labels === false; render(); });
  document.addEventListener("change", (e) => { if (e.target.closest(".zslot")) { const c = zonalCountry(); S.zs = { ...(S.zs || {}), [c]: e.target.value }; render(); } });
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
  const L = window.BECC_LINKS || {};
  const gh = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
  const li = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M13.6 0H2.4A2.4 2.4 0 0 0 0 2.4v11.2A2.4 2.4 0 0 0 2.4 16h11.2a2.4 2.4 0 0 0 2.4-2.4V2.4A2.4 2.4 0 0 0 13.6 0zM4.9 13.3H2.6V6h2.3v7.3zM3.7 5a1.3 1.3 0 1 1 0-2.7 1.3 1.3 0 0 1 0 2.7zm9.6 8.3H11V9.8c0-.9 0-2-1.2-2s-1.4.9-1.4 1.9v3.6H6V6h2.2v1h.1c.3-.6 1.1-1.2 2.2-1.2 2.4 0 2.8 1.6 2.8 3.6v3.9z"/></svg>';
  const links = [L.github ? `<a class="ico" href="${L.github}" target="_blank" rel="noopener" aria-label="GitHub profile" title="GitHub">${gh}</a>` : "",
    L.linkedin ? `<a class="ico" href="${L.linkedin}" target="_blank" rel="noopener" aria-label="LinkedIn profile" title="LinkedIn">${li}</a>` : ""].join("");
  $("foot").innerHTML = `<span class="src">Sources: ${src}</span><span class="sig">Developed by RCBuenaventura using Claude Opus 5.5${links}</span>`;
}
function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }

init().catch((e) => { console.error(e); $("updated").textContent = "Could not load data: " + e.message; });
