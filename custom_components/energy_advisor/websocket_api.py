"""What the Energy Advisor page needs: the chosen sources with their live state, and the latest figures."""
from __future__ import annotations

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er

from .const import *

BAD = ("unknown", "unavailable", "none", "")
SOURCES = [
    (CONF_IMPORT_RATE_SENSOR, "Import rate"), (CONF_OFFPEAK_SENSOR, "Cheap-window flag"), (CONF_EXPORT_RATE_SENSOR, "Export rate"),
    (CONF_GAS_RATE_SENSOR, "Gas rate"), (CONF_SOLAR_POWER, "Solar generation"), (CONF_HOUSE_POWER, "House consumption"),
    (CONF_GRID_POWER, "Grid power"), (CONF_BATTERY_SOC, "Battery charge"), (CONF_BATTERY_PSENSOR, "Battery power"),
    (CONF_BATTERY_CAP_SENSOR, "Battery capacity"), (CONF_GAS_METER, "Gas used yesterday"), (CONF_ELEC_METER, "Electricity used yesterday"),
]
ENTITY_KEYS = ["grid_price", "effective_price", "band", "price_level", "gas_price", "export_price", "cheap_supply_w", "headroom_w",
               "headroom_essential_w", "cheap_source", "battery_soc", "battery_protect_soc", "battery_runway_h", "cheap_power_available"]


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_status)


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
        st = hass.states.get(eid) if eid else None
        rows.append({"key": key, "label": label, "entity": eid, "name": (st.attributes.get("friendly_name") if st else None) or eid,
                     "set": bool(eid), "state": st.state if st else None, "unit": st.attributes.get("unit_of_measurement") if st else None,
                     "ok": st is not None and str(st.state).lower() not in BAD})
    entities = {}
    for key in ENTITY_KEYS:
        for dom in ("sensor", "binary_sensor"):
            eid = reg.async_get_entity_id(dom, DOMAIN, f"{DOMAIN}_{key}")
            if eid:
                entities[key] = eid
                break
    typed = {k: o.get(k) for k in (CONF_RATE_DAY, CONF_RATE_NIGHT, CONF_RATE_PEAK, CONF_RATE_EXPORT, CONF_GAS_PRICE, CONF_NIGHT_START, CONF_NIGHT_END,
                                   CONF_BATTERY, CONF_BATTERY_RESERVE, CONF_BATTERY_MAX_KW, CONF_BATTERY_RT, CONF_TYPICAL_LOAD_W, CONF_IMPORT_LIMIT_KW,
                                   CONF_CHEAP_BELOW, CONF_EXPENSIVE_ABOVE)}
    connection.send_result(msg["id"], {"data": coordinator.data or {}, "sources": rows, "entities": entities, "typed": typed})
