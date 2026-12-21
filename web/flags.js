/* Small SVG flags (simplified). Windows has no flag emoji, so the page draws its own. 18x12 box. */
"use strict";
const FLAGS = (() => {
  const H = (...c) => c.map((col, i) => `<rect y="${(12 / c.length) * i}" width="18" height="${12 / c.length + 0.05}" fill="${col}"/>`).join("");
  const V = (...c) => c.map((col, i) => `<rect x="${(18 / c.length) * i}" width="${18 / c.length + 0.05}" height="12" fill="${col}"/>`).join("");
  const N = (bg, cross, inner) => `<rect width="18" height="12" fill="${bg}"/><rect x="5" width="3" height="12" fill="${cross}"/><rect y="4.5" width="18" height="3" fill="${cross}"/>` +
    (inner ? `<rect x="5.75" width="1.5" height="12" fill="${inner}"/><rect y="5.25" width="18" height="1.5" fill="${inner}"/>` : "");
  const eu = Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * 2 * Math.PI; return `<circle cx="${(9 + 3.6 * Math.sin(a)).toFixed(2)}" cy="${(6 - 3.6 * Math.cos(a)).toFixed(2)}" r="0.55" fill="#ffcc00"/>`; }).join("");
  return {
    EU: `<rect width="18" height="12" fill="#003399"/>${eu}`,
    DE: H("#000", "#dd0000", "#ffce00"), AT: H("#c8102e", "#fff", "#c8102e"), NL: H("#ae1c28", "#fff", "#21468b"),
    LU: H("#ed2939", "#fff", "#00a1de"), EE: H("#0072ce", "#000", "#fff"), LT: H("#fdb913", "#006a44", "#c1272d"),
    RU: H("#fff", "#0039a6", "#d52b1e"), SI: H("#fff", "#005da4", "#ed1c24"), SK: H("#fff", "#0b4ea2", "#ee1c25"),
    HU: H("#ce2939", "#fff", "#477050"), HR: H("#ff0000", "#fff", "#171796"), UA: H("#0057b7", "#ffd700"), PL: H("#fff", "#dc143c"),
    BY: H("#c8313e", "#c8313e", "#4aa657"), LV: `<rect width="18" height="12" fill="#9e3039"/><rect y="4.8" width="18" height="2.4" fill="#fff"/>`,
    FR: V("#0055a4", "#fff", "#ef4135"), BE: V("#000", "#fdda24", "#ef3340"), IT: V("#009246", "#fff", "#ce2b37"),
    IE: V("#169b62", "#fff", "#ff883e"), AD: V("#10069f", "#fedd00", "#d50032"),
    ES: `<rect width="18" height="12" fill="#c60b1e"/><rect y="3" width="18" height="6" fill="#ffc400"/>`,
    PT: `<rect width="18" height="12" fill="#da291c"/><rect width="7.2" height="12" fill="#046a38"/><circle cx="7.2" cy="6" r="2.4" fill="#ffe900"/>`,
    CH: `<rect width="18" height="12" fill="#da291c"/><rect x="7.8" y="2.5" width="2.4" height="7" fill="#fff"/><rect x="5.5" y="4.8" width="7" height="2.4" fill="#fff"/>`,
    DK: N("#c8102e", "#fff"), NO: N("#ba0c2f", "#fff", "#00205b"), SE: N("#006aa7", "#fecc02"), FI: N("#fff", "#002f6c"),
    GB: `<rect width="18" height="12" fill="#012169"/><path d="M0 0L18 12M18 0L0 12" stroke="#fff" stroke-width="2.4"/><path d="M0 0L18 12M18 0L0 12" stroke="#c8102e" stroke-width="0.8"/>` +
      `<rect x="7.5" width="3" height="12" fill="#fff"/><rect y="4.5" width="18" height="3" fill="#fff"/><rect x="8.1" width="1.8" height="12" fill="#c8102e"/><rect y="5.1" width="18" height="1.8" fill="#c8102e"/>`,
    CZ: `<rect width="18" height="12" fill="#fff"/><rect y="6" width="18" height="6" fill="#d7141a"/><path d="M0 0L9 6L0 12Z" fill="#11457e"/>`,
    MA: `<rect width="18" height="12" fill="#c1272d"/><path d="M9 3.6l.7 2.1h2.2l-1.8 1.3.7 2.1L9 7.8 7.2 9.1l.7-2.1-1.8-1.3h2.2z" fill="none" stroke="#006233" stroke-width="0.6"/>`,
  };
})();
/** Inline SVG flag for an ISO code (or EU); empty when we have no drawing. */
function flag(cc) {
  const f = FLAGS[cc]; if (!f) return "";
  return `<svg class="flag" viewBox="0 0 18 12" width="18" height="12" role="img" aria-label="${cc} flag"><clipPath id="fc-${cc}"><rect width="18" height="12" rx="1.5"/></clipPath><g clip-path="url(#fc-${cc})">${f}</g><rect x=".25" y=".25" width="17.5" height="11.5" rx="1.4" fill="none" stroke="rgba(0,0,0,.18)" stroke-width=".5"/></svg>`;
}
