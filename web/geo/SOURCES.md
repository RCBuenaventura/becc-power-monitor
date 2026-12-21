# Map geometry

- `europe-laea.json`: countries from Natural Earth 1:50m admin-0 (public domain). Bidding zones of
  Norway (NO1-NO5), Sweden (SE1-SE4) and Denmark (DK1, DK2) from the geojson files shipped with
  entsoe-py (MIT licence, https://github.com/EnergieID/entsoe-py), which credit NVE for Norway and
  natomraden.se for Sweden. Projected to ETRS89-LAEA (EPSG:3035), in km, simplified to about 3 km.
- `anchors.json`: hand-placed label and arrow points per country (LAEA km); zone points are the
  representative point of each zone polygon.
