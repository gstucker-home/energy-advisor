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

# rates schedule: the supplier's own list of slots (shape of Octopus's current day rates), already in pence
D = lambda h, m=0, day=30: dt.datetime(2026, 12, day, h, m, tzinfo=dt.timezone.utc)
slots = []
for k in range(96):                                     # two days of half-hour slots
    s = D(0) + dt.timedelta(minutes=30 * k)
    p = 12.6841 if (1 <= (k % 48) < 15) else 30.49      # 00:30 to 07:30 cheap
    slots.append((s, s + dt.timedelta(minutes=30), p))
per = pricing.merge_periods(slots)
assert len(per) == 5 and [round(p, 4) for _, _, p in per] == [30.49, 12.6841, 30.49, 12.6841, 30.49]   # 00:00-00:30 high, night, day (to 00:30 next day), night, day
assert per[1][0] == D(0, 30) and per[1][1] == D(7, 30) and per[2][0] == D(7, 30)
assert pricing.schedule_now(slots, D(14)) == 30.49 and pricing.schedule_now(slots, D(3)) == 12.6841 and pricing.schedule_now(slots, D(8, 0, 5)) is None
# unit of the schedule comes from the import sensor, else from size
assert pricing.schedule_factor([0.3049, 0.126841], 0.3049, 30.49) == 100.0 and pricing.schedule_factor([30.49, 12.68], 30.49, 30.49) == 1.0
assert pricing.schedule_factor([0.3049, 0.126841], None, None) == 100.0 and pricing.schedule_factor([30.49, 12.68], None, None) == 1.0
# next cheap slot comes from the schedule, not from typed hours
oo = {**o, CONF_CHEAP_BELOW: 15, CONF_NIGHT_START: "22:00:00", CONF_NIGHT_END: "23:00:00"}      # typed hours deliberately wrong
assert abs(pricing.hours_until_cheap(D(14), oo, R(schedule=slots)) - 10.5) < 1e-9               # 14:00 to 00:30 tomorrow
assert pricing.hours_until_cheap(D(3), oo, R(schedule=slots)) == 0.0
assert abs(pricing.hours_until_cheap(D(0, 15), oo, R(schedule=slots)) - 0.25) < 1e-9
assert abs(pricing.hours_until_cheap(D(14), oo, R(schedule=slots, off_peak=False)) - 10.5) < 1e-9 and pricing.hours_until_cheap(D(14), oo, R(schedule=slots, off_peak=True)) == 0.0
assert abs(pricing.hours_until_cheap(D(14), {**o, CONF_NIGHT_START: "00:30:00", CONF_NIGHT_END: "07:30:00"}, R()) - 10.5) < 1e-9  # no schedule: typed hours as before

# reading slots from any supplier's layout
from datetime import datetime as _dt
P = lambda x: x if hasattr(x, "year") else _dt.fromisoformat(str(x).replace("Z", "+00:00"))
octo = {"rates": [{"start": "2026-12-30T00:00:00+00:00", "end": "2026-12-30T00:30:00+00:00", "value_inc_vat": 0.3049, "is_capped": False},
                  {"start": "2026-12-30T00:30:00+00:00", "end": "2026-12-30T01:00:00+00:00", "value_inc_vat": 0.126841}], "min_rate": 0.12, "mpan": "1"}
got = pricing.parse_slots(octo, P)
assert [(s.hour, s.minute, v) for s, e, v in got] == [(0, 0, 0.3049), (0, 30, 0.126841)]
nord = {"raw_today": [{"start": D(0), "end": D(1), "value": 85.5}, {"start": D(1), "end": D(2), "value": 70.0}],
        "raw_tomorrow": [{"start": D(0, 0, 31), "end": D(1, 0, 31), "value": 60.0}], "today": [85.5, 70.0], "unit": "EUR/MWh"}
got = pricing.parse_slots(nord, P)
assert len(got) == 3 and got[0][2] == 85.5 and got[2][0].day == 31                      # datetimes as well as text; today + tomorrow; plain number lists ignored
amber = {"forecasts": [{"start_time": "2026-12-30T10:00:00Z", "end_time": "2026-12-30T10:30:00Z", "per_kwh": 21.4}]}
assert pricing.parse_slots(amber, P)[0][2] == 21.4
assert pricing.parse_slots({"rates": [{"start": "x", "end": "y", "value": 1}]}, lambda x: None) == []     # unreadable times: nothing, no crash
assert pricing.parse_slots({"rates": [{"start": "2026-12-30T01:00:00+00:00", "end": "2026-12-30T00:00:00+00:00", "value": 1}]}, P) == []  # end before start
assert pricing.parse_slots({"state_class": "measurement", "friendly_name": "x"}, P) == [] and pricing.parse_slots(None, P) == []
dup = {"a": [{"start": D(0), "end": D(1), "value": 5.0}], "b": [{"start": D(0), "end": D(1), "value": 5.0}]}
assert len(pricing.parse_slots(dup, P)) == 1

# restart / flaky sensor: hold the last complete answer for a while, then say unknown (never a confident "grid price")
good = {"effective_price": 12.0, "price_level": "cheap", "cheap_supply_w": 6000, "headroom_w": 5000, "headroom_essential_w": 5000,
        "cheap_source": "solar_battery", "cheap_power_available": True, "battery_runway_h": None}
fresh = lambda: {"grid_price": 30.49, "band": "day", "effective_price": 30.49, "cheap_source": "grid_expensive", "headroom_w": None, "gas_price": 7.59}
d = pricing.hold_or_blank(fresh(), good, 30, [])
assert d["incomplete"] == [] and d["stale"] is False and d["effective_price"] == 30.49          # nothing missing: untouched
d = pricing.hold_or_blank(fresh(), good, 120, ["solar_power_sensor"])
assert d["stale"] is True and d["effective_price"] == 12.0 and d["headroom_w"] == 5000 and d["incomplete"] == ["solar_power_sensor"] and d["grid_price"] == 30.49
d = pricing.hold_or_blank(fresh(), good, 301, ["solar_power_sensor"])                           # too old
assert d["stale"] is False and all(d[k] is None for k in pricing.CHEAP_KEYS) and d["grid_price"] == 30.49 and d["band"] == "day"
d = pricing.hold_or_blank(fresh(), None, None, ["house_power_sensor", "battery_soc"])           # just restarted: nothing to hold
assert all(d[k] is None for k in pricing.CHEAP_KEYS) and d["incomplete"] == ["house_power_sensor", "battery_soc"]

# loads: named power sensors
okp = lambda v, d: isinstance(v, str) and v.startswith("sensor.") and "sensor" in d
good = [{"name": " A/C lounge ", "entity": "sensor.ac_lounge_power"}, {"name": "Freezer", "entity": "sensor.freezer_power", "junk": 1}]
new, err = options.clean({"x": 1}, {CONF_LOADS: good}, okp)
assert err is None and new[CONF_LOADS] == [{"name": "A/C lounge", "entity": "sensor.ac_lounge_power"}, {"name": "Freezer", "entity": "sensor.freezer_power"}] and new["x"] == 1
assert options.clean({}, {CONF_LOADS: []}, okp)[0] == {CONF_LOADS: []}                                # removing the last load
for bad in ("sensor.a", [{"name": "", "entity": "sensor.a"}], [{"name": "x" * 41, "entity": "sensor.a"}], [{"name": "A", "entity": "light.a"}],
            [{"name": "A", "entity": None}], [{"name": "A", "entity": "sensor.a"}, {"name": "B", "entity": "sensor.a"}], ["sensor.a"],
            [{"name": str(i), "entity": f"sensor.s{i}"} for i in range(31)]):
    assert options.clean({}, {CONF_LOADS: bad}, okp)[0] is None, bad
assert len(options.clean({}, {CONF_LOADS: [{"name": str(i), "entity": f"sensor.s{i}"} for i in range(30)]}, okp)[0][CONF_LOADS]) == 30


# --- detecting known integrations ---
detect = load("detect").detect
A = "sensor.alpha_ess_x_instantaneous_"
ents = [("octopus_energy", "sensor.octopus_energy_electricity_1_2_current_rate"),
        ("octopus_energy", "sensor.octopus_energy_electricity_1_3_export_current_rate"),
        ("octopus_energy", "sensor.octopus_energy_gas_9_8_current_rate"),
        ("octopus_energy", "event.octopus_energy_electricity_1_2_current_day_rates"),
        ("octopus_energy", "event.octopus_energy_electricity_1_3_export_current_day_rates"),
        ("alphaess", A + "generation"), ("alphaess", A + "battery_soc")]
o, f = detect(ents)
assert o["import_rate_sensor"].endswith("1_2_current_rate"), o
assert o["export_rate_sensor"].endswith("export_current_rate")
assert o["gas_rate_sensor"].startswith("sensor.octopus_energy_gas")
assert o["rates_sensor"].endswith("1_2_current_day_rates")
assert o["solar_power_sensor"] == A + "generation" and o["battery_enabled"] is True
assert detect([("hue", "light.x")]) == ({}, {})
assert "import_rate_sensor" not in detect(ents + [("octopus_energy", "sensor.octopus_energy_electricity_5_6_current_rate")])[0]

# --- generic detection (any supplier / inverter) ---
cand = load("detect").candidates
def it(e, p, dc=None, u=None): return {"entity_id": e, "platform": p, "device_class": dc, "unit": u}
items = [it("sensor.nord_price", "nordpool", "monetary", "EUR/kWh"), it("sensor.other_price", "nordpool", "monetary", "EUR/kWh"),
         it("binary_sensor.nord_flag", "nordpool"),
         it("sensor.sol_total", "solis", "energy", "kWh"), it("sensor.sol_pv_w", "solis", "power", "W"),
         it("sensor.sol_soc", "solis", "battery", "%"), it("sensor.sol_cap", "solis", "energy_storage", "kWh"),
         it("sensor.kettle_w", "tuya", "power", "W"), it("sensor.cpu", "systemmonitor", None, "%")]
o, l = cand(items, {"import_price": "sensor.nord_price", "entities": ["sensor.sol_total"]})
assert o["import_rate_sensor"] == "sensor.nord_price"
assert o["solar_power_sensor"] == "sensor.sol_pv_w" and o["battery_soc"] == "sensor.sol_soc" and o["battery_enabled"] is True
assert "sensor.kettle_w" not in l["solar_power_sensor"] and "sensor.cpu" not in l["battery_soc"]
assert o["offpeak_sensor"] == "binary_sensor.nord_flag"
assert "export_rate_sensor" not in o and len(l["export_rate_sensor"]) == 2
assert "solar_power_sensor" not in cand(items + [it("sensor.sol_pv2", "solis", "power", "W")], {"entities": ["sensor.sol_total"]})[0]

# --- battery maximum output sensor is detected for AlphaESS ---
o2, _ = detect([("alphaess", "sensor.alpha_x_inverter_nominal_power"), ("alphaess", "sensor.alpha_x_instantaneous_battery_soc")])
assert o2["battery_max_sensor"].endswith("inverter_nominal_power"), o2
assert pricing.to_watts(3.0, "kW") == 3000

# --- unknown battery maximum counts as zero and is flagged, never a silent 5 kW ---
assert pricing.battery_out_w({}) == 0.0 and pricing.battery_out_w({"battery_max_kw": 3}) == 3000.0
_o = {"battery_enabled": True, "battery_max_kw": 0.0}
_r = pricing.Readings(import_rate_p=30.49, soc=80.0, solar_w=200.0, house_w=700.0)
_s0 = pricing.snapshot(T(12), {**_o}, _r)
assert _s0["battery_max_unknown"] is True and _s0["cheap_supply_w"] == 200, _s0
_s3 = pricing.snapshot(T(12), {**_o, "battery_max_kw": 3.0}, _r)
assert _s3["battery_max_unknown"] is False and _s3["cheap_supply_w"] == 3200, _s3

# --- Octopus previous-day meters are found ---
o3, _ = detect([("octopus_energy", "sensor.octopus_energy_gas_g4_42_previous_accumulative_consumption_kwh"),
                ("octopus_energy", "sensor.octopus_energy_electricity_19_2000_previous_accumulative_consumption"),
                ("octopus_energy", "sensor.octopus_energy_electricity_19_2000_previous_accumulative_consumption_peak")])
assert o3["gas_meter_sensor"].endswith("consumption_kwh") and o3["electricity_meter_sensor"].endswith("2000_previous_accumulative_consumption"), o3
print("all pure tests passed")

# ---- supplier page: only the supplier integration's own entities ----
supplier = load("supplier")
NOW = dt.datetime(2027, 1, 1, 10, 0, tzinfo=dt.timezone.utc)
parse = lambda x: x if hasattr(x, "year") else dt.datetime.fromisoformat(str(x))
I = "sensor.octopus_energy_electricity_X_1_"
G = "sensor.octopus_energy_gas_Y_2_"
slot = lambda h, v: {"start": f"2027-01-01T{h:02d}:00:00+00:00", "end": f"2027-01-01T{h:02d}:30:00+00:00", "value_inc_vat": v}
states = {
    I + "current_rate": ("0.3049", {"unit_of_measurement": "GBP/kWh", "tariff": "E-2R", "end": "2027-01-02T00:30:00+00:00", "mpan": "1", "is_smart_meter": True}),
    I + "next_rate": ("0.126841", {"unit_of_measurement": "GBP/kWh", "start": "2027-01-02T00:30:00+00:00"}),
    I + "current_standing_charge": ("0.441703", {}),
    "event.octopus_energy_electricity_X_1_current_day_rates": ("t", {"rates": [slot(9, 0.3049), slot(10, 0.126841)]}),
    I + "previous_accumulative_consumption": ("10.302", {"last_reset": "2026-12-30T00:00:00+00:00", "charges": [{"start": "2026-12-30T00:00:00+00:00", "consumption": 1.0}]}),
    I + "previous_accumulative_cost": ("1.9", {"last_reset": "2026-12-30T00:00:00+00:00", "standing_charge": 0.44, "total_without_standing_charge": 1.46,
                                              "charges": [{"start": "2026-12-30T00:00:00+00:00", "rate": 0.3049, "consumption": 1.0}]}),
    G + "current_rate": ("0.07588", {"unit_of_measurement": "GBP/kWh"}),
    "sensor.octopus_energy_a_1_wheel_of_fortune_spins_gas": ("2", {}),
    "calendar.octopus_energy_a_1_octoplus_power_down": ("off", {}),
}
opts = {CONF_IMPORT_RATE_SENSOR: I + "current_rate", CONF_GAS_RATE_SENSOR: G + "current_rate"}
r = supplier.build(opts, "octopus_energy", list(states), states.get, parse, NOW, "Octopus Energy")
assert r["supplier"] == "Octopus Energy" and abs(r["electricity"]["now_p"] - 30.49) < 1e-6 and r["electricity"]["next_p"] == 12.6841
assert r["electricity"]["standing_p"] == 44.17 and [s["p"] for s in r["electricity"]["today"]] == [30.49, 12.684]
y = r["electricity_yesterday"]
assert y["day"] == "2026-12-30" and y["kwh"] == 10.302 and y["cost"] == 1.9 and y["standing"] == 0.44 and y["slots"][0]["rate_p"] == 30.49
assert abs(y["avg_p"] - 14.17) < 0.01 and r["gas_yesterday"] is None and any("gas" in m.lower() for m in r["missing"])
assert r["extras"]["spins"] == {"gas": 2} and r["extras"]["power_down"]["on"] is False
# no supplier chosen, and a supplier that is not Octopus: no guessing beyond the rates
assert supplier.build({}, None, [], states.get, parse, NOW)["found"] is False
o2 = supplier.build(opts, "other_supplier", [], states.get, parse, NOW, "Other")
assert o2["electricity_yesterday"] is None and o2["electricity"]["now_p"] == 30.49 and o2["supplier"] == "Other"
print("supplier ok")

# ---- solar page: the Energy dashboard's counters, whatever the manufacturer ----
solar = load("solar")
c = solar.dashboard_counters({"energy_sources": [
    {"type": "solar", "stat_energy_from": "sensor.pv"},
    {"type": "battery", "stat_energy_from": "sensor.dis", "stat_energy_to": "sensor.chg"},
    {"type": "grid", "stat_energy_from": "sensor.imp", "stat_energy_to": "sensor.exp"},
    {"type": "grid", "flow_from": [{"stat_energy_from": "sensor.imp2"}], "flow_to": [{"stat_energy_to": "sensor.exp2"}]}]})
assert c == {"solar": ["sensor.pv"], "import": ["sensor.imp", "sensor.imp2"], "export": ["sensor.exp", "sensor.exp2"], "charge": ["sensor.chg"], "discharge": ["sensor.dis"]}, c
assert solar.dashboard_counters({})["solar"] == []
print("solar ok")
