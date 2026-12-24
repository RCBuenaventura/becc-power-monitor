<p>
  <img src="web/img/crest.png" alt="Bayes Business School crest" height="64">
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/img/becc-dark.png">
    <img src="web/img/becc.png" alt="Bayes Energy &amp; Commodities Club" height="64">
  </picture>
</p>

# BECC Power Monitor

A website with European power market data, updated every day.
Made for the Bayes Energy & Commodities Club, Power Markets team.

## What you see

| Section | What it shows |
|---|---|
| Key figures | Price, demand, renewable share, net imports and temperature, compared with the previous period and last year |
| Generation mix | Share of each technology, for the period and day by day |
| Map | Europe: average price per country. One country: flows with its neighbours and how full each connection is |
| Imports and exports by border | Daily flows with each neighbour, with a summary table. In the Europe view: daily prices by country |
| Day-ahead price | Daily price against the two previous years |
| Weather | Temperature, rain and wind against the two previous years |

## How to use it

1. **Pick a region** at the top, or click a country on the map.
2. **Pick the dates**: a half-month from the list, a *Custom interval* or a *Single day*.
3. **Click a legend item or a bar** to focus on it. Click again to go back.
4. **Check the data** with the source links under each chart. They open the original data for the same country and dates (some by month or by day).
5. **Take it with you**: copy or expand any chart with its corner buttons, or press *Download .xlsx*.

## Good to know

* Days follow Central European time. Values are daily averages or totals, so hourly peaks are not visible.
* The Great Britain price is a short-term market index, not the day-ahead auction.
* **FB** in the border table means the border has no fixed capacity, so no utilisation is shown.

More detail: [data sources](docs/DATA_SOURCES.md) · [metrics](docs/METRICS.md) · [maintenance and setup](docs/MAINTENANCE.md)

Data: Energy-Charts.info (CC BY 4.0), Red Eléctrica de España, Elexon, ENTSO-E, Ember (CC BY 4.0), Open-Meteo (CC BY 4.0), ECB.
