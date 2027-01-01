"""Validation for settings saved from the page. Pure Python, no Home Assistant imports, so it can be tested on its own."""
from __future__ import annotations

from .const import *
from .pricing import parse_minutes

NUM = {
    CONF_RATE_DAY: (0, 200), CONF_RATE_NIGHT: (0, 200), CONF_RATE_PEAK: (0, 200), CONF_RATE_EXPORT: (0, 200), CONF_GAS_PRICE: (0, 200),
    CONF_CHEAP_BELOW: (0, 200), CONF_EXPENSIVE_ABOVE: (0, 200), CONF_BATTERY_MAX_KW: (0, 50), CONF_BATTERY_RT: (50, 100),
    CONF_BATTERY_RESERVE: (0, 100), CONF_BATTERY_KWH: (0, 100), CONF_TYPICAL_LOAD_W: (50, 10000), CONF_IMPORT_LIMIT_KW: (1, 100),
}
TIMES = (CONF_NIGHT_START, CONF_NIGHT_END, CONF_PEAK_START, CONF_PEAK_END)
BOOLS = (CONF_BATTERY, CONF_BATTERY_INVERT)
ENTS = {  # setting: allowed entity domains. An empty value removes the setting.
    CONF_IMPORT_RATE_SENSOR: ("sensor",), CONF_OFFPEAK_SENSOR: ("binary_sensor",), CONF_EXPORT_RATE_SENSOR: ("sensor",), CONF_GAS_RATE_SENSOR: ("sensor",), CONF_RATES_SENSOR: ("event", "sensor"),
    CONF_BATTERY_SOC: ("sensor",), CONF_BATTERY_PSENSOR: ("sensor",), CONF_BATTERY_CAP_SENSOR: ("sensor",), CONF_BATTERY_MAX_SENSOR: ("sensor",),
    CONF_SOLAR_POWER: ("sensor",), CONF_HOUSE_POWER: ("sensor",), CONF_GRID_POWER: ("sensor",),
    CONF_GAS_METER: ("sensor",), CONF_ELEC_METER: ("sensor",),
    CONF_E_SOLAR: ("sensor",), CONF_E_IMPORT: ("sensor",), CONF_E_EXPORT: ("sensor",), CONF_E_CHARGE: ("sensor",), CONF_E_DISCHARGE: ("sensor",),
}
MAX_LOADS = 30
SETTING_KEYS = list(NUM) + list(TIMES) + list(BOOLS) + list(ENTS) + [CONF_LOADS]


def clean_loads(value, entity_ok) -> tuple[list | None, str | None]:
    """A list of loads [{'name', 'entity'}], each a named power sensor. (None, message) when anything is wrong."""
    if not isinstance(value, list) or len(value) > MAX_LOADS:
        return None, f"loads must be a list of at most {MAX_LOADS}"
    out, seen = [], set()
    for item in value:
        name = str(item.get("name", "")).strip() if isinstance(item, dict) else ""
        entity = item.get("entity") if isinstance(item, dict) else None
        if not name or len(name) > 40:
            return None, "every load needs a name of up to 40 characters"
        if not entity_ok(entity, ("sensor",)):
            return None, f"{entity} is not a suitable power sensor for the load {name}"
        if entity in seen:
            return None, f"{entity} is listed twice"
        seen.add(entity)
        out.append({"name": name, "entity": entity})
    return out, None


def clean(base: dict, incoming: dict, entity_ok) -> tuple[dict | None, str | None]:
    """The options after applying `incoming` to `base`, or (None, a message for the user) when something is not valid.
    `entity_ok(entity_id, domains)` says whether an entity exists and is of an allowed kind."""
    out = dict(base)
    for key, value in incoming.items():
        if key in NUM:
            lo, hi = NUM[key]
            try:
                number = float(value)
            except (TypeError, ValueError):
                number = None
            if number is None or not lo <= number <= hi:
                return None, f"{key} must be a number from {lo} to {hi}"
            out[key] = number
        elif key in TIMES:
            try:
                parts = str(value).split(":")
                minutes = parse_minutes(value)
                if not (0 <= int(parts[0]) < 24 and 0 <= int(parts[1]) < 60):
                    raise ValueError
            except (ValueError, IndexError):
                return None, f"{key} must be a time like 07:30"
            out[key] = f"{minutes // 60:02d}:{minutes % 60:02d}:00"
        elif key in BOOLS:
            out[key] = bool(value)
        elif key == CONF_LOADS:
            loads, error = clean_loads(value, entity_ok)
            if loads is None:
                return None, error
            out[key] = loads
        elif key in ENTS:
            if value in (None, ""):
                out.pop(key, None)
            elif entity_ok(value, ENTS[key]):
                out[key] = value
            else:
                return None, f"{value} is not a suitable entity for {key}"
        else:
            return None, f"{key} is not a setting"
    return out, None
