"""Constants for Energy Advisor. Option keys match Climate Control's so its settings import directly."""
DOMAIN = "energy_advisor"

# --- typed tariff: the fallback when no live rate sensor is chosen --------------------------------
CONF_RATE_DAY = "rate_day"            # pence per kWh
CONF_RATE_NIGHT = "rate_night"        # pence per kWh; also the cost basis for charging the battery
CONF_NIGHT_START = "night_start"
CONF_NIGHT_END = "night_end"
CONF_RATE_PEAK = "rate_peak"          # pence per kWh; 0 means the tariff has no peak rate
CONF_PEAK_START = "peak_start"
CONF_PEAK_END = "peak_end"
CONF_RATE_EXPORT = "rate_export"      # pence per kWh paid for exported solar; what a solar kWh is really worth
CONF_GAS_PRICE = "gas_price"          # pence per kWh of gas
CONF_CHEAP_BELOW = "cheap_below"               # pence per kWh: at or below this the level is 'cheap'
CONF_EXPENSIVE_ABOVE = "expensive_above"       # pence per kWh: at or above this the level is 'expensive'

# --- live rate sensors from any supplier integration; they win over typed rates. Units are read from each sensor. ----
CONF_IMPORT_RATE_SENSOR = "import_rate_sensor"    # current import rate, any per-kWh price unit
CONF_OFFPEAK_SENSOR = "offpeak_sensor"            # binary sensor: on during the cheap window
CONF_EXPORT_RATE_SENSOR = "export_rate_sensor"
CONF_GAS_RATE_SENSOR = "gas_rate_sensor"
CONF_LOADS = "loads"                                 # [{"name": ..., "entity": ...}]: power sensors of individual loads (CT clamps, smart plugs)
CONF_RATES_SENSOR = "rates_sensor"                  # event entity listing every rate slot of today (start, end, price)

# --- battery ------------------------------------------------------------------------------------
CONF_BATTERY = "battery_enabled"
CONF_BATTERY_SOC = "battery_soc"                  # sensor, percent
CONF_BATTERY_PSENSOR = "battery_power_sensor"     # live battery power, watts, positive = discharging
CONF_BATTERY_INVERT = "battery_power_inverted"    # True when the sensor reports positive while CHARGING
CONF_BATTERY_MAX_KW = "battery_max_kw"            # maximum battery output in kW; 0 = unknown, so the battery counts as zero cheap supply
CONF_BATTERY_MAX_SENSOR = "battery_max_sensor"      # sensor with the inverter/battery maximum output (kW or W); replaces the typed maximum when it reports
CONF_BATTERY_RT = "battery_roundtrip"             # percent
CONF_BATTERY_RESERVE = "battery_reserve"          # percent: never counted as available
CONF_BATTERY_CAP_SENSOR = "battery_capacity_sensor"  # installed capacity, kWh
CONF_BATTERY_KWH = "battery_kwh"                  # typed capacity, used when there is no capacity sensor
CONF_TYPICAL_LOAD_W = "typical_load_w"            # average house load, used to protect charge for the hours before cheap power returns

# --- solar, house and grid ----------------------------------------------------------------------
CONF_SOLAR_POWER = "solar_power_sensor"           # live solar generation, watts
CONF_HOUSE_POWER = "house_power_sensor"           # live house consumption, watts, NOT including battery charging
CONF_GRID_POWER = "grid_power_sensor"             # live grid power, watts (cross-check only)
CONF_IMPORT_LIMIT_KW = "import_limit_kw"          # supply limit: the headroom shown during the cheap window

# --- previous-day usage -------------------------------------------------------------------------
CONF_E_SOLAR = "solar_energy_sensor"             # kWh counters for the Solar and storage page; empty = the Home Assistant Energy dashboard's
CONF_E_IMPORT = "grid_import_energy_sensor"
CONF_E_EXPORT = "grid_export_energy_sensor"
CONF_E_CHARGE = "battery_charge_energy_sensor"
CONF_E_DISCHARGE = "battery_discharge_energy_sensor"
CONF_GAS_METER = "gas_meter_sensor"            # yesterday's gas use, kWh
CONF_ELEC_METER = "electricity_meter_sensor"   # yesterday's electricity use, kWh


DEFAULTS = {
    CONF_RATE_DAY: 28.0, CONF_RATE_NIGHT: 12.0, CONF_NIGHT_START: "00:30:00", CONF_NIGHT_END: "07:30:00",
    CONF_RATE_PEAK: 0.0, CONF_PEAK_START: "16:00:00", CONF_PEAK_END: "19:00:00", CONF_RATE_EXPORT: 15.0,
    CONF_GAS_PRICE: 7.0,
    CONF_BATTERY: False, CONF_BATTERY_INVERT: False, CONF_BATTERY_MAX_KW: 0.0, CONF_BATTERY_RT: 90, CONF_BATTERY_RESERVE: 20,
    CONF_BATTERY_KWH: 0.0, CONF_TYPICAL_LOAD_W: 500.0, CONF_IMPORT_LIMIT_KW: 10.0,
    CONF_CHEAP_BELOW: 15.0, CONF_EXPENSIVE_ABOVE: 25.0,
}
