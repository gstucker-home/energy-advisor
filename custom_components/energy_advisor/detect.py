"""Find known supplier and inverter integrations among the registered entities (pure: no Home Assistant imports).

Only integrations listed here are recognised. Each is matched by the integration that owns the entity and
a documented entity-id ending, never by guessing from a name. Anything not recognised is chosen by hand.
"""
from __future__ import annotations

from .const import *

# platform -> [(option key, domain of entity, must end with, must contain, must not contain)]
KNOWN = {
    "octopus_energy": [
        (CONF_IMPORT_RATE_SENSOR, "sensor", "_current_rate", "electricity", "_export_"),
        (CONF_OFFPEAK_SENSOR, "binary_sensor", "_off_peak", "electricity", "_export_"),
        (CONF_EXPORT_RATE_SENSOR, "sensor", "_export_current_rate", "electricity", None),
        (CONF_GAS_RATE_SENSOR, "sensor", "_current_rate", "gas", None),
        (CONF_RATES_SENSOR, "event", "_current_day_rates", "electricity", "_export_"),
        (CONF_GAS_METER, "sensor", "_previous_accumulative_consumption_kwh", "gas", None),
        (CONF_ELEC_METER, "sensor", "_previous_accumulative_consumption", "electricity", "_export_"),
    ],
    "alphaess": [
        (CONF_SOLAR_POWER, "sensor", "_instantaneous_generation", None, None),
        (CONF_HOUSE_POWER, "sensor", "_instantaneous_load", None, None),
        (CONF_GRID_POWER, "sensor", "_instantaneous_grid_i_o_total", None, None),
        (CONF_BATTERY_SOC, "sensor", "_instantaneous_battery_soc", None, None),
        (CONF_BATTERY_PSENSOR, "sensor", "_instantaneous_battery_i_o", None, None),
        (CONF_BATTERY_CAP_SENSOR, "sensor", "_installed_capacity", None, None),
        (CONF_BATTERY_MAX_SENSOR, "sensor", "_inverter_nominal_power", None, None),
    ],
}
LABELS = {"octopus_energy": "Octopus Energy", "alphaess": "AlphaESS"}
SUPPLIERS = ("octopus_energy",)   # the integrations above that are energy suppliers (the others are inverters)


def detect(entities):
    """entities: iterable of (platform, entity_id). Returns (options, found) where found maps a
    friendly integration name to the list of option keys filled from it. A key is only filled when
    exactly one entity qualifies, so an ambiguous match is left for the user."""
    entities = list(entities)
    options, found = {}, {}
    for platform, rules in KNOWN.items():
        for key, domain, ends, has, hasnt in rules:
            hits = [e for p, e in entities if p == platform and e.startswith(domain + ".") and e.endswith(ends)
                    and (not has or has in e) and (not hasnt or hasnt not in e)]
            if len(hits) == 1:
                options[key] = hits[0]
                found.setdefault(LABELS[platform], []).append(key)
    if CONF_BATTERY_SOC in options:
        options[CONF_BATTERY] = True
    elif any(p == "alphaess" for p, _ in entities):
        options[CONF_BATTERY] = False
    return options, found


# ---- generic detection, for any supplier or inverter ------------------------------------------------

def _per_kwh(unit):
    u = (unit or "").lower().replace(" ", "")
    return u.endswith("/kwh") or u.endswith("/mwh") or u.endswith("/wh")


def candidates(items, energy):
    """items: list of dicts {entity_id, platform, device_class, unit} for every usable entity.
    energy: what the Home Assistant Energy dashboard knows: {"import_price", "export_price", "gas_price"
    (entity ids or None), "entities": [entity ids of its grid, solar and battery sources]}.
    Returns (options, lists): options = a value for each field that has exactly one candidate (or that
    the Energy dashboard names), lists = the short candidate list for every field."""
    energy = energy or {}
    by_id = {i["entity_id"]: i for i in items}
    platforms = {by_id[e]["platform"] for e in energy.get("entities", []) if e in by_id and by_id[e]["platform"]}

    def pick(pred, within=None):
        pool = [i for i in items if (within is None or i["platform"] in within) and pred(i)]
        return sorted(i["entity_id"] for i in pool)

    prices = pick(lambda i: i["entity_id"].startswith("sensor.") and _per_kwh(i["unit"]))
    lists = {
        CONF_IMPORT_RATE_SENSOR: prices, CONF_EXPORT_RATE_SENSOR: prices, CONF_GAS_RATE_SENSOR: prices,
    }
    in_scope = platforms or None
    power = pick(lambda i: i["entity_id"].startswith("sensor.") and i["device_class"] == "power", in_scope)
    for k in (CONF_SOLAR_POWER, CONF_HOUSE_POWER, CONF_GRID_POWER, CONF_BATTERY_PSENSOR):
        lists[k] = power
    lists[CONF_BATTERY_SOC] = pick(lambda i: i["entity_id"].startswith("sensor.") and i["device_class"] == "battery" and i["unit"] == "%", in_scope)
    lists[CONF_BATTERY_CAP_SENSOR] = pick(lambda i: i["entity_id"].startswith("sensor.") and i["device_class"] == "energy_storage", in_scope)

    options = {}
    named = {CONF_IMPORT_RATE_SENSOR: energy.get("import_price"), CONF_EXPORT_RATE_SENSOR: energy.get("export_price"), CONF_GAS_RATE_SENSOR: energy.get("gas_price")}
    for k, v in named.items():
        if v and v in by_id:
            options[k] = v
    # the off-peak flag comes from the same integration as the import price
    imp = by_id.get(options.get(CONF_IMPORT_RATE_SENSOR, ""))
    flags = pick(lambda i: i["entity_id"].startswith("binary_sensor."), {imp["platform"]} if imp and imp["platform"] else set())
    lists[CONF_OFFPEAK_SENSOR] = flags
    for k, v in lists.items():
        if k not in options and len(v) == 1:
            options[k] = v[0]
    if CONF_BATTERY_SOC in options:
        options[CONF_BATTERY] = True
    return options, lists
