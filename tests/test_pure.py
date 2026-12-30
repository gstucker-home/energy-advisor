"""Tests for the parts of Energy Advisor that need no Home Assistant: pricing, headroom and settings validation.
Run:  python tests/test_pure.py"""
import datetime as dt, importlib.util, os, sys, types

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "custom_components", "energy_advisor")
pkg = types.ModuleType("ea"); pkg.__path__ = [BASE]; sys.modules["ea"] = pkg


def load(name):
    spec = importlib.util.spec_from_file_location("ea." + name, os.path.join(BASE, name + ".py"))
    mod = importlib.util.module_from_spec(spec); sys.modules["ea." + name] = mod; spec.loader.exec_module(mod); return mod


const, pricing, options = load("const"), load("pricing"), load("options")
from ea.const import *  # noqa: E402

T = lambda h, m=0: dt.datetime(2026, 12, 30, h, m)
o = {CONF_BATTERY: True, CONF_BATTERY_MAX_KW: 3.0, CONF_BATTERY_RESERVE: 20, CONF_RATE_NIGHT: 12.68, CONF_RATE_DAY: 30.49, CONF_BATTERY_RT: 90, CONF_TYPICAL_LOAD_W: 500, CONF_GAS_PRICE: 7.59}
R = pricing.Readings
live = dict(import_rate_p=30.49, off_peak=False, export_rate_p=12.0, soc=82.4, battery_w=-335.79, capacity_kwh=11.468, solar_w=752, house_w=416.21, grid_w=0)

# units: read from the sensor, never guessed
assert abs(pricing.to_pence(0.3049, "GBP/kWh") - 30.49) < 1e-9 and pricing.to_pence(30.49, "p/kWh") == 30.49
assert pricing.to_pence(250, "EUR/MWh") == 25.0 and pricing.to_pence(0.3, None) is None and pricing.to_pence(0.3, "GBP") is None
assert pricing.to_watts(1.2, "kW") == 1200 and pricing.to_watts(5, "V") is None and pricing.to_kwh(500, "Wh") == 0.5

# windows
assert pricing.in_window(T(0, 30), "00:30:00", "07:30:00") and not pricing.in_window(T(7, 30), "00:30:00", "07:30:00")
assert pricing.in_window(T(23), "22:00", "06:00") and pricing.in_window(T(5), "22:00", "06:00") and not pricing.in_window(T(12), "22:00", "06:00")
assert not pricing.in_window(T(12), "10:00", "10:00")

# tariff: live sensors win over typed rates; the peak window wins when the tariff has a peak rate
assert pricing.tariff(T(14), o, R(**live)) == (30.49, "day")
assert pricing.tariff(T(2), o) == (12.68, "night") and pricing.tariff(T(14), o) == (30.49, "day")
assert pricing.tariff(T(17), {**o, CONF_RATE_PEAK: 40.0}) == (40.0, "peak")
assert pricing.tariff(T(14), o, R(import_rate_p=25.0, off_peak=True)) == (25.0, "night")  # the supplier flag decides the band

# snapshot at 14:00 with the readings taken from the live system
s = pricing.snapshot(T(14), o, R(**live))
assert s["cheap_supply_w"] == 3752 and s["headroom_w"] == 3336 and s["cheap_source"] == "solar_battery"
assert s["effective_price"] == 12.0 and s["price_level"] == "cheap" and s["cheap_power_available"] is True
assert abs(s["battery_protect_soc"] - 65.8) < 0.1          # 20 + 0.5 kW x 10.5 h / 11.468 kWh
low = pricing.snapshot(T(14), o, R(**{**live, "soc": 50, "solar_w": 0, "battery_w": 420}))   # below the protected level
assert low["headroom_w"] == -416 and low["headroom_essential_w"] == 2584 and low["cheap_power_available"] is False
night = pricing.snapshot(T(2), o, R(**{**live, "import_rate_p": 12.68, "off_peak": True, "solar_w": 0, "battery_w": -3000}))
assert night["cheap_source"] == "grid_offpeak" and night["hours_until_cheap"] == 0 and night["effective_price"] == 12.68
none = pricing.snapshot(T(10), o, R())                     # no sensors at all: typed rates, nothing invented
assert none["headroom_w"] is None and none["cheap_power_available"] is None and none["grid_price"] == 30.49
assert pricing.snapshot(T(22), o, R(**{**live, "solar_w": 0, "battery_w": 420, "soc": 60}))["battery_protect_soc"] < 31   # cheap power is 2.5 h away

# options: validation for what the page saves
ok = lambda v, d: v.startswith("sensor.") and "sensor" in d
new, err = options.clean({"x_other": 1}, {CONF_RATE_DAY: "31.5", CONF_NIGHT_START: "01:00", CONF_BATTERY: 1, CONF_IMPORT_RATE_SENSOR: "sensor.a"}, ok)
assert err is None and new == {"x_other": 1, CONF_RATE_DAY: 31.5, CONF_NIGHT_START: "01:00:00", CONF_BATTERY: True, CONF_IMPORT_RATE_SENSOR: "sensor.a"}, new
assert options.clean({CONF_IMPORT_RATE_SENSOR: "sensor.a"}, {CONF_IMPORT_RATE_SENSOR: ""}, ok)[0] == {}     # empty removes it
for bad in ({CONF_RATE_DAY: -1}, {CONF_RATE_DAY: "abc"}, {CONF_BATTERY_RESERVE: 101}, {CONF_NIGHT_START: "25:00"}, {CONF_NIGHT_END: "soon"},
            {CONF_GAS_RATE_SENSOR: "binary_sensor.x"}, {"nonsense": 1}, {CONF_OFFPEAK_SENSOR: "sensor.a"}):
    assert options.clean({}, bad, ok)[0] is None, bad
assert options.clean({CONF_RATE_DAY: 30}, {CONF_RATE_DAY: -1}, ok)[0] is None                      # a refused save leaves the original alone

print("all pure tests passed")
