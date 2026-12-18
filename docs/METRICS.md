# Fixed benchmark metrics (season 2026-27)

Club rule: data figures are agreed **before the first report** and kept from report to report so
changes can be compared. The pack computes everything marked (auto); the analyst adds the rest.

## Definitions (all markets)
| Metric | Definition |
|---|---|
| Base | Mean of hourly prices over the period (hourly = mean of four 15-min prices) |
| Peak | Mon-Fri 08:00-20:00 CET |
| Min / Max | 15-min extremes |
| Neg. intervals | Number of 15-min intervals with price < 0 (and ≤ 0 on the dashboard) |
| Change | vs previous half-month (same length) and vs same dates last year |
| Spread A-B | Hourly price A minus price B, averaged |
| Coupled % | Share of hours with abs(spread) < 0.01 EUR/MWh (no congestion between the two zones) |
| Net flow | Physical (Energy-Charts/ENTSO-E) or scheduled (REE) energy, GWh, + = import |
| Temperature anomaly | Population-weighted mean vs mean of the same dates in the previous 5 years |
| CCGT SRMC (indicative) | gas / 0.52 + EUA × 0.202 / 0.52 (config/markets.yaml) |

## Part 1. Data (every market)
* Day-ahead base, peak, min, max, change (auto)
* Front-month, front-quarter and Cal forwards: settlement and 2-week change (manual: Bloomberg/EEX/OMIP/Nasdaq)
* Fuels and carbon: TTF (or NBP/MIBGAS), EUA (UKA for GB), API2 coal (manual)
* Positioning: EEX/Nasdaq open interest where available (manual; no COT exists for European power)

## Parts 2 to 4, per market
| Market | Supply (Part 2) | Demand (Part 3) | Storage & differentials (Part 4) |
|---|---|---|---|
| GB | Wind GW; CCGT output and spark spread; nuclear availability; interconnector net imports by link | INDO/ITSDO vs LY; temperature & HDD; NESO margin notices | Rough/NBP-TTF; GB-FR, GB-NO2, GB-DK1 spreads and flows |
| Germany | Wind + solar GW; residual load; lignite/coal/gas output; dunkelflaute days | Load vs LY; temperature | German gas storage % (AGSI+); DE-FR, DE-NO2, DE-DK1 spreads and flows |
| France | Nuclear output/availability (REMIT); hydro reservoir; wind + solar | Load vs LY; thermosensitivity; temperature | French gas storage; FR net exports per border |
| Nordics | Hydro balance and reservoir vs median; nuclear availability (SE, FI); wind | Load vs LY; temperature | System vs area prices; exports to DE/NL/GB/Baltics |
| Iberia | Wind GW vs LY; CCGT output and share; nuclear availability (Spanish 7.1 GW fleet, refuelling); hydro output; solar and zero-price hours | REE demand vs LY (working days); temperature | ES-FR spread, coupling, scheduled exchanges; ES-PT splitting; ES-MA exports; hydro reserves (MITECO) |

## Interconnections section
Spreads and coupling % for every border in `config/markets.yaml`; flows per country; capacity changes
(e.g. Bay of Biscay ES-FR link, +2.2 GW, marine works to summer 2027 per REE).
