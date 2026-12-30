"""What the Energy Advisor page needs: the chosen sources with their live state, and the latest figures."""
from __future__ import annotations

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er

from .const import *
from . import pricing
from .options import SETTING_KEYS, clean

BAD = ("unknown", "unavailable", "none", "")
SOURCES = [
    (CONF_IMPORT_RATE_SENSOR, "Import rate"), (CONF_OFFPEAK_SENSOR, "Low-rate (off-peak) flag"), (CONF_EXPORT_RATE_SENSOR, "Export rate"),
    (CONF_GAS_RATE_SENSOR, "Gas rate"), (CONF_RATES_SENSOR, "Rates schedule"), (CONF_SOLAR_POWER, "Solar generation"), (CONF_HOUSE_POWER, "House consumption"),
    (CONF_GRID_POWER, "Grid power"), (CONF_BATTERY_SOC, "Battery charge"), (CONF_BATTERY_PSENSOR, "Battery power"),
    (CONF_BATTERY_CAP_SENSOR, "Battery capacity"), (CONF_BATTERY_MAX_SENSOR, "Battery maximum output"), (CONF_GAS_METER, "Gas used yesterday"), (CONF_ELEC_METER, "Electricity used yesterday"),
]
ENTITY_KEYS = ["grid_price", "effective_price", "band", "price_level", "gas_price", "export_price", "cheap_supply_w", "headroom_w",
               "headroom_essential_w", "cheap_source", "battery_soc", "battery_protect_soc", "battery_runway_h", "cheap_power_available"]


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_status)
    websocket_api.async_register_command(hass, ws_set_options)


@websocket_api.websocket_command({vol.Required("type"): "energy_advisor/status"})
@callback
def ws_status(hass, connection, msg):
    coordinator = next(iter(hass.data.get(DOMAIN, {}).values()), None)
    if coordinator is None:
        connection.send_error(msg["id"], "not_loaded", "Energy Advisor is not set up")
        return
    o, reg = coordinator.opts, er.async_get(hass)
    rows = []
    for key, label in SOURCES:
        eid = o.get(key)
        auto = key == CONF_RATES_SENSOR and not eid and coordinator.slots and coordinator.sched_entity
        if auto:
            eid, label = coordinator.sched_entity, "Rates schedule (found automatically)"
        st = hass.states.get(eid) if eid else None
        rows.append({"key": key, "label": label, "entity": eid, "name": (st.attributes.get("friendly_name") if st else None) or eid,
                     "set": bool(eid), "auto": bool(auto), "state": (f"{len(st.attributes.get('rates') or [])} rate slots" if key == CONF_RATES_SENSOR and st else st.state if st else None), "unit": st.attributes.get("unit_of_measurement") if st else None,
                     "ok": st is not None and str(st.state).lower() not in BAD})
    entities = {}
    for key in ENTITY_KEYS:
        for dom in ("sensor", "binary_sensor"):
            eid = reg.async_get_entity_id(dom, DOMAIN, f"{DOMAIN}_{key}")
            if eid:
                entities[key] = eid
                break
    options = {k: {**DEFAULTS, **o}.get(k) for k in SETTING_KEYS}
    options[CONF_LOADS] = list(o.get(CONF_LOADS) or [])
    loads = []
    for item in options[CONF_LOADS]:
        st = hass.states.get(item.get("entity"))
        watts, unit = None, (st.attributes.get("unit_of_measurement") if st else None)
        if st is not None and str(st.state).lower() not in BAD:
            try:
                watts = pricing.to_watts(float(st.state), unit)
            except (TypeError, ValueError):
                watts = None
        loads.append({"name": item.get("name"), "entity": item.get("entity"), "watts": None if watts is None else round(watts, 1), "unit": unit, "ok": watts is not None})
    connection.send_result(msg["id"], {"data": coordinator.data or {}, "sources": rows, "entities": entities, "typed": options, "options": options, "loads": loads})


def _entity_ok(hass, value, domains) -> bool:
    return isinstance(value, str) and value.split(".")[0] in domains and (hass.states.get(value) is not None or er.async_get(hass).async_get(value) is not None)


@websocket_api.websocket_command({vol.Required("type"): "energy_advisor/set_options", vol.Required("options"): dict})
@websocket_api.require_admin
@callback
def ws_set_options(hass, connection, msg):
    """Save settings from the page. Anything unknown or out of range is refused with a message the page shows."""
    coordinator = next(iter(hass.data.get(DOMAIN, {}).values()), None)
    if coordinator is None:
        connection.send_error(msg["id"], "not_loaded", "Energy Advisor is not set up")
        return
    new, error = clean(dict(coordinator.entry.options), msg["options"], lambda v, d: _entity_ok(hass, v, d))
    if new is None:
        connection.send_error(msg["id"], "invalid", error)
        return
    hass.config_entries.async_update_entry(coordinator.entry, options=new)  # the entry's update listener reloads the integration
    connection.send_result(msg["id"], {"saved": sorted(msg["options"])})
