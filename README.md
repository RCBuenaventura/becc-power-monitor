<img src="docs/img/logos.png" alt="Bayes Business School and Bayes Energy &amp; Commodities Club" width="560">

# BECC Power Monitor

This website tracks power markets in 17 European countries. We built it for the Power Markets team of the Bayes Energy & Commodities Club, and it downloads new data once a day.

Start on the Europe map, which has the average day-ahead price in each country. Click a country to open its page:

* Generation by technology, for the whole period and by day
* Imports and exports with each neighbour, and how much of each connection was in use
* Day-ahead prices, next to the same dates in the two previous years
* Temperature, rain and wind, with the same comparison

## Using it

Choose a half-month from the date list, or set your own dates with *Custom interval* or *Single day*.

Click a border, a technology or a country in a chart legend to focus on it. A second click brings the rest back.

You can check our numbers against the original data: the links under each chart open the source for the country you are viewing. Some sources only show a full month or a single day.

To use a chart in a report, copy it as an image from its top right corner. *Download .xlsx* gives you the numbers.

## Before you quote a number

* We use daily averages and totals in Central European time, so you won't see hourly peaks.
* For Great Britain we use Elexon's market index. The day-ahead auction price has no free source.
* Our "Gas" figure includes cogeneration, so for Spain it is higher than Red Eléctrica's "Combined cycle".
* Red Eléctrica corrects its first figures. We download its last 35 days again on each update.
* "FB" in the border table marks a flow-based border. It has no fixed capacity, so we leave utilisation out.

## Documentation

[Data sources](docs/DATA_SOURCES.md), [metrics](docs/METRICS.md) and [setup and maintenance](docs/MAINTENANCE.md).

Data from Energy-Charts.info (CC BY 4.0), Red Eléctrica, Elexon, ENTSO-E, Ember (CC BY 4.0), Open-Meteo (CC BY 4.0) and the ECB.
