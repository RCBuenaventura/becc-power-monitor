# Data sources

All endpoints below were called successfully on 18 Dec 2026 when this repo was set up.
If a source changes its API, the daily run keeps going and the failure shows in the dashboard's
**Data status** table; fix the adapter in `src/powermon/sources/`.

## Energy-Charts API (Fraunhofer ISE)
* Base: `https://api.energy-charts.info` · no key · **CC BY 4.0**, cite "Energy-Charts.info" (original
  source is named in each response, e.g. SMARD/ENTSO-E).
* Rate limit: **2 requests per minute per endpoint** (HTTP 429 above that). The adapter waits 31 s.
* `price?bzn=ES&start=YYYY-MM-DD&end=YYYY-MM-DD` → `unix_seconds`, `price` (EUR/MWh, 15-min since Oct 2025)
* `public_power?country=es&start=…&end=…` → `production_types[{name, data}]` in **MW**, includes `Load`, `Residual load`
* `cbpf?country=fr&start=…&end=…` → `countries[{name, data}]` in **GW**, + = import into `country` (converted to MW)

## REE REData (Spain)
* Base: `https://apidatos.ree.es/en/datos/{category}/{widget}` · no key
* Params: `start_date=YYYY-MM-DDT00:00`, `end_date=…T23:59`, `time_trunc=hour|day|month`
* Widgets used: `generacion/estructura-generacion`, `demanda/evolucion`,
  `intercambios/{francia,portugal,marruecos,andorra}-frontera-programado` (scheduled; the physical
  `…-frontera` series lag about a week), `mercados/precios-mercados-tiempo-real` (spot and PVPC)
* Exchanges sign: negative = export from Spain.

## Elexon Insights Solution (GB)
* Base: `https://data.elexon.co.uk/bmrs/api/v1` · no key
* `datasets/FUELHH?settlementDateFrom=…&settlementDateTo=…` generation by fuel (MW), interconnectors as
  `INTFR, INTIFA2, INTELEC, INTNED, INTNEM, INTNSL, INTVKL, INTIRL, INTEW, INTGRNL` (+ = import)
* `datasets/MID?from=…Z&to=…Z` Market Index Data (GBP/MWh, providers APXMIDP and N2EXMIDP)
* `demand/outturn?settlementDateFrom=…&settlementDateTo=…` INDO and ITSDO (MW)
* **Caveat:** MID is a short-term index, not the GB day-ahead auction. Do not quote it as
  "GB day-ahead". EPEX SPOT and Nord Pool publish the auction prices, but their terms do not allow
  republishing them without written consent, so the GB page only links to them.

## Open-Meteo
* Archive `https://archive-api.open-meteo.com/v1/archive` (ERA5-based, lags a few days) topped up with
  the forecast endpoint's `past_days`. No key, CC BY 4.0.
* Population-weighted mean of the cities in `config/markets.yaml`; HDD base 15.5 C.

## ECB Data Portal
* `https://data-api.ecb.europa.eu/service/data/EXR/D.GBP.EUR.SP00.A?format=csvdata` (GBP per EUR).
  Fallback: the latest `EURGBP` row in `config/manual_inputs.csv`.

## ENTSO-E Transparency Platform (optional)
* Needs a token: register at transparency.entsoe.eu, then email transparency@entsoe.eu with subject
  "Restful API access". Store it as the `ENTSOE_API_KEY` repository secret.
* Adds day-ahead NTC per border (utilisation = flow / NTC) and weekly hydro reservoir filling.

## Manual inputs
`config/manual_inputs.csv`, one row per figure: `date,series,value,unit,source,entered_by`.
Suggested series names: `TTF_M1`, `NBP_M1`, `MIBGAS_PVB_DA`, `EUA_DEC26`, `UKA_DEC26`, `API2_M1`,
`OMIP_ES_Q1-27`, `EEX_DE_CAL-27`, `EEX_FR_Q1-27`, `NASDAQ_NORDIC_SYS_Q1-27`, `EURGBP`.
Enter Friday settlements once a week; quote the source exactly (web page and contract).
