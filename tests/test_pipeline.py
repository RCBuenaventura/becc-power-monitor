"""Offline tests: parsers (on response shapes recorded Dec 2026), metrics against published
figures, and an end-to-end pack/site build on the December 2026 snapshot."""
import pandas as pd
import pytest

from powermon import loaders, metrics
from powermon.config import Period, biweekly_period
from powermon.sources import elexon, energy_charts, redata

DEC = Period.from_strings("2026-12-01", "2026-12-15")


# ---------- parsers ----------
def test_energy_charts_parsers():
    j = {"unix_seconds": [1797202800, 1797203700], "price": [100.0, None]}
    assert energy_charts.parse_price(j)["price"].tolist() == [100.0]
    j = {"unix_seconds": [1797202800], "countries": [{"name": "Spain", "data": [1.5]}, {"name": "sum", "data": [-2.0]}]}
    assert energy_charts.parse_cbpf(j)["Spain"].iloc[0] == 1500.0  # GW -> MW
    j = {"unix_seconds": [1797202800], "production_types": [{"name": "Nuclear", "data": [6100]}]}
    assert energy_charts.parse_public_power(j)["Nuclear"].iloc[0] == 6100


def test_redata_parser():
    j = {"included": [{"type": "Demand", "attributes": {"title": "Demand", "values": [
        {"datetime": "2026-12-01T00:00:00.000+01:00", "value": 815574.0}]}}]}
    df = redata.parse(j)
    assert df.index[0] == pd.Timestamp("2026-11-30 23:00", tz="UTC")
    assert df["Demand"].iloc[0] == 815574.0


def test_elexon_parsers():
    rows = [{"startTime": "2026-12-14T00:00:00Z", "fuelType": "WIND", "generation": 5000},
            {"startTime": "2026-12-14T00:00:00Z", "fuelType": "INTFR", "generation": -900}]
    df = elexon.parse_fuelhh(rows)
    assert df.loc[pd.Timestamp("2026-12-14", tz="UTC"), "INTFR"] == -900
    mid = elexon.parse_mid([{"startTime": "2026-12-14T02:00:00Z", "dataProvider": "APXMIDP", "price": 127.74},
                            {"startTime": "2026-12-14T02:00:00Z", "dataProvider": "N2EXMIDP", "price": 0}])
    assert mid["price_gbp"].iloc[0] == 127.74


# ---------- periods ----------
def test_periods():
    assert DEC.previous().start == pd.Timestamp("2026-11-16") and DEC.previous().end == pd.Timestamp("2026-11-30")
    p = biweekly_period(pd.Timestamp("2026-12-18", tz="Europe/Paris"))
    assert (p.start, p.end) == (pd.Timestamp("2026-12-01"), pd.Timestamp("2026-12-15"))
    p = biweekly_period(pd.Timestamp("2027-01-02", tz="Europe/Paris"))
    assert (p.start, p.end) == (pd.Timestamp("2026-12-16"), pd.Timestamp("2026-12-31"))


# ---------- metrics vs published figures ----------
def test_spain_daily_matches_omie_press(december_store):
    es = loaders.prices(["ES"])["ES"]
    daily = metrics.to_local(metrics.hourly(es)).resample("D").mean()
    # OMIE daily averages reported in the press: 1-Dec 227.08 (Articulo14), 14-Dec 214.96 (EFE)
    assert daily.loc["2026-12-01"] == pytest.approx(227.08, abs=0.01)
    assert daily.loc["2026-12-14"] == pytest.approx(214.96, abs=0.01)


def test_price_table_and_spreads(december_store):
    pr = loaders.prices(["ES", "PT", "FR", "DE-LU"])
    t = metrics.price_table(pr, DEC)
    assert t.loc["ES", "base"] == pytest.approx(216.16, abs=0.01)
    assert t.loc["ES", "base_prev"] == pytest.approx(148.14, abs=0.01)
    s = metrics.spread_table(pr, DEC)
    assert s.loc["ES-PT", "converged_share"] == pytest.approx(85.8, abs=0.1)
    assert s.loc["ES-FR", "avg_spread"] < 0


def test_mix_and_flows(december_store):
    gen = loaders.generation("iberia")
    mix = metrics.mix_table(gen, DEC)
    assert mix.loc["Wind", "GWh_cur"] == pytest.approx(1647.4, abs=0.5)
    assert mix["share_cur"].sum() == pytest.approx(100)
    ex = loaders.spain_exchanges()
    ft = metrics.flow_table(ex, DEC)
    assert ft.loc["Portugal", "net_GWh"] == pytest.approx(-705.2, abs=0.5)


# ---------- end to end ----------
def test_pack_build(december_store, tmp_path, monkeypatch):
    from powermon import pack

    monkeypatch.setattr(pack, "PACK_DIR", tmp_path / "packs")
    out = pack.build("iberia", DEC)
    assert any(out.glob("*.docx")) and (out / "tables.xlsx").exists()
    assert len(list((out / "figures").glob("*.png"))) >= 5
    out = pack.build("interconnections", DEC)
    assert any(out.glob("*.docx"))


def test_web_build(december_store, tmp_path):
    import json

    from powermon import webdata

    info = webdata.build_site(tmp_path / "site")
    assert (tmp_path / "site" / "index.html").exists() and (tmp_path / "site" / "geo" / "europe-laea.json").exists()
    daily = json.loads((tmp_path / "site" / "data" / "daily.json").read_text())
    meta = json.loads((tmp_path / "site" / "data" / "meta.json").read_text())
    assert info["days"] == len(daily["dates"]) and meta["last_date"] == daily["dates"][-1]
    i = daily["dates"].index("2026-12-10")
    assert daily["price"]["ES"][i] is not None
    assert {"europe", "iberia", "fr", "de", "gb", "nordics", "se", "ch"} <= set(meta["regions"])
    assert meta["countries"]["SE"]["zones"] == ["SE1", "SE2", "SE3", "SE4"] and meta["countries"]["FR"]["view"] == "fr"
    # every array lines up with the date axis
    for z, arr in daily["price"].items():
        assert len(arr) == len(daily["dates"]), z
    for k, arr in daily["flows"].items():
        assert len(arr) == len(daily["dates"]), k
