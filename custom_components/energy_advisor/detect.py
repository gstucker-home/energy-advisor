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
    ],
    "alphaess": [
        (CONF_SOLAR_POWER, "sensor", "_instantaneous_generation", None, None),
        (CONF_HOUSE_POWER, "sensor", "_instantaneous_load", None, None),
        (CONF_GRID_POWER, "sensor", "_instantaneous_grid_i_o_total", None, None),
        (CONF_BATTERY_SOC, "sensor", "_instantaneous_battery_soc", None, None),
        (CONF_BATTERY_PSENSOR, "sensor", "_instantaneous_battery_i_o", None, None),
        (CONF_BATTERY_CAP_SENSOR, "sensor", "_installed_capacity", None, None),
    ],
}
LABELS = {"octopus_energy": "Octopus Energy", "alphaess": "AlphaESS"}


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
