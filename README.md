<p align="center">
  <img src="docs/img/logos.png" alt="Bayes Business School and Bayes Energy &amp; Commodities Club" width="560">
</p>

# BECC Power Monitor

**[Open the dashboard](https://rcbuenaventura.github.io/becc-power-monitor/)**

This website tracks power markets in 17 European countries. It was built for the Power Markets team of the Bayes Energy & Commodities Club and downloads new data once a day.

Start on the Europe map, which has the average price in each country. Click a country to open its page:

* Generation by technology, for the whole period and by day
* Imports and exports with each neighbour, and how much of each connection was in use
* Day-ahead prices, next to the same dates in the two previous years
* Temperature, rain and wind, with the same comparison

## Using it

Choose a half-month from the date list, or set other dates with *Custom interval* or *Single day*.

Click a border, a technology or a country in a chart legend to focus on it. A second click brings the rest back.

To check a number against the original data, use the links under each chart. They open the source for the selected country. Some sources only show a full month or a single day.

To use a chart in a report, copy it as an image from its top right corner. *Download .xlsx* saves the numbers.

## Before quoting a number

* All values are daily averages or totals in Central European time. Hourly peaks do not show.
* The price for Great Britain is Elexon's Market Index Price, based on short-term trades close to delivery. It is not the day-ahead auction price, so do not quote it as one. The GB page links to the auction results on EPEX SPOT and Nord Pool.
* "Gas" includes cogeneration, so for Spain it is higher than Red Eléctrica's "Combined cycle".
* Red Eléctrica corrects its first figures. Each update downloads its last 35 days again.
* "FB" in the border table marks a flow-based border. It has no fixed capacity, so the table leaves utilisation out.

## Documentation

[Data sources](docs/DATA_SOURCES.md), [metrics](docs/METRICS.md) and [setup and maintenance](docs/MAINTENANCE.md).

Data from Energy-Charts.info (CC BY 4.0), Red Eléctrica, Elexon, ENTSO-E, Ember (CC BY 4.0), Open-Meteo (CC BY 4.0) and the ECB.
