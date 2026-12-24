"""Run pipeline.update end to end with every HTTP adapter replaced by canned responses."""
import pandas as pd

from powermon import pipeline, store
from powermon.sources import elexon, energy_charts, fx, redata, weather


def _idx(n=96, freq="15min"):
    return pd.date_range("2026-12-14", periods=n, freq=freq, tz="UTC")


def test_update_offline(monkeypatch):
    monkeypatch.setattr(energy_charts, "price", lambda b, s, e: pd.DataFrame({"price": 100.0}, index=_idx()))
    monkeypatch.setattr(energy_charts, "public_power", lambda c, s, e: pd.DataFrame(
        {"Nuclear": 6000.0, "Wind onshore": 3000.0, "Load": 30000.0, "Residual load": 27000.0}, index=_idx()))
    monkeypatch.setattr(energy_charts, "cbpf", lambda c, s, e: pd.DataFrame({"France": 500.0, "sum": 500.0}, index=_idx()))
    hh = _idx(48, "30min")
    monkeypatch.setattr(elexon, "mid", lambda s, e: pd.DataFrame({"price_gbp": 86.0}, index=hh))
    monkeypatch.setattr(elexon, "fuelhh", lambda s, e: pd.DataFrame({"WIND": 5000.0, "CCGT": 12000.0, "INTFR": -900.0}, index=hh))
    monkeypatch.setattr(elexon, "demand", lambda s, e: pd.DataFrame({"INDO": 30000.0, "ITSDO": 32000.0}, index=hh))
    monkeypatch.setattr(fx, "gbp_per_eur", lambda s, e: pd.Series(0.86, index=pd.date_range(s, e, freq="D")))
    # REE: an old first estimate is stored; the run must fetch far enough back to replace it
    old = pd.date_range("2026-11-20", periods=1, tz="UTC")
    store.write(pd.DataFrame({"Wind": 900.0}, index=old), "redata_generation", "es")
    monkeypatch.setattr(redata, "fetch", lambda k, s, e, time_trunc="day": pd.DataFrame(
        {"saldo" if k.startswith("exch") else "Wind": 24000.0}, index=pd.date_range(s, e, tz="UTC")))
    monkeypatch.setattr(weather, "daily_temperature", lambda c, s, e: pd.DataFrame(
        {"temp_pw": 9.0, "hdd": 6.5}, index=pd.date_range("2026-12-14", periods=1, tz="UTC")))
    status = pipeline.update("2026-12-14", "2026-12-14")
    failed = {k: v for k, v in status.items() if v.get("ok") is False}
    assert not failed, failed
    gb = store.read("price_da", "GB")
    assert round(gb["price"].iloc[0], 2) == round(86 / 0.86, 2)  # GBP -> EUR
    assert "France (IFA)" in store.read("flows", "gb").columns
    assert store.read("redata_generation", "es").loc[old[0], "Wind"] == 1000.0  # 24000 MWh/day -> MW
