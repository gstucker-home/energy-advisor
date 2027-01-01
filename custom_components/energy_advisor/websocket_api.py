"""What the Energy Advisor page needs: the chosen sources with their live state, and the latest figures."""
from __future__ import annotations

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er

from .const import *
from homeassistant.util import dt as dt_util

from . import pricing, supplier
from .solar import dashboard_counters
from .detect import LABELS, SUPPLIERS, detect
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
    websocket_api.async_register_command(hass, ws_supplier)
    websocket_api.async_register_command(hass, ws_supplier_setup)
    websocket_api.async_register_command(hass, ws_solar)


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
    connection.send_result(msg["id"], {"suppliers": _suppliers(hass, o, reg), "data": coordinator.data or {}, "sources": rows, "entities": entities, "typed": options, "options": options, "loads": loads})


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


@websocket_api.websocket_command({vol.Required("type"): "energy_advisor/supplier"})
@callback
def ws_supplier(hass, connection, msg):
    """The Supplier page: the supplier integration's own sensors and nothing else."""
    coordinator = next(iter(hass.data.get(DOMAIN, {}).values()), None)
    if coordinator is None:
        connection.send_error(msg["id"], "not_loaded", "Energy Advisor is not set up")
        return
    o, reg = coordinator.opts, er.async_get(hass)
    anchor = next((o.get(k) for k in (CONF_IMPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR, CONF_EXPORT_RATE_SENSOR) if o.get(k)), None)
    entry = reg.async_get(anchor) if anchor else None
    platform, title, ids, account = None, None, [], None
    if entry is not None:
        platform = entry.platform
        ce = hass.config_entries.async_get_entry(entry.config_entry_id) if entry.config_entry_id else None
        title = LABELS.get(platform) or str(platform).replace("_", " ").title()
        account = ce.title if ce else None
        if entry.config_entry_id:
            ids = [e.entity_id for e in er.async_entries_for_config_entry(reg, entry.config_entry_id)]

    def get(eid):
        st = hass.states.get(eid) if eid else None
        return None if st is None else (st.state, dict(st.attributes))

    data = supplier.build(o, platform, ids, get, lambda x: x if hasattr(x, "year") else dt_util.parse_datetime(str(x)), dt_util.now(), title)
    data["integration"] = platform
    data["account"] = account
    data["sensors"] = [{"label": l, "entity": e} for l, e in (("Import rate", o.get(CONF_IMPORT_RATE_SENSOR)), ("Low-rate flag", o.get(CONF_OFFPEAK_SENSOR)),
                       ("Export rate", o.get(CONF_EXPORT_RATE_SENSOR)), ("Gas rate", o.get(CONF_GAS_RATE_SENSOR))) if e]
    connection.send_result(msg["id"], data)


SUPPLIER_KEYS = (CONF_IMPORT_RATE_SENSOR, CONF_OFFPEAK_SENSOR, CONF_EXPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR, CONF_RATES_SENSOR, CONF_GAS_METER, CONF_ELEC_METER)


def _suppliers(hass, o, reg) -> dict:
    """The supplier integration in use (from the rate sensors chosen) and the recognised supplier integrations installed."""
    current = None
    for key in (CONF_IMPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR, CONF_EXPORT_RATE_SENSOR):
        eid = o.get(key)
        entry = reg.async_get(eid) if eid else None
        if entry is not None:
            current = {"platform": entry.platform, "label": LABELS.get(entry.platform) or str(entry.platform).replace("_", " ").title()}
            break
        if eid:
            current = {"platform": None, "label": "Chosen by hand"}
    platforms = {e.platform for e in reg.entities.values() if e.platform in SUPPLIERS}
    return {"current": current, "available": [{"platform": p, "label": LABELS.get(p, p)} for p in sorted(platforms)]}


@websocket_api.websocket_command({vol.Required("type"): "energy_advisor/supplier_setup", vol.Required("platform"): vol.Any(str, None)})
@websocket_api.require_admin
@callback
def ws_supplier_setup(hass, connection, msg):
    """Use a supplier integration (its sensors are found automatically) or, with platform null, stop using one."""
    coordinator = next(iter(hass.data.get(DOMAIN, {}).values()), None)
    if coordinator is None:
        connection.send_error(msg["id"], "not_loaded", "Energy Advisor is not set up")
        return
    reg, platform = er.async_get(hass), msg["platform"]
    if platform is None:
        incoming = {k: "" for k in SUPPLIER_KEYS}
    else:
        if platform not in SUPPLIERS:
            connection.send_error(msg["id"], "unknown_supplier", "Energy Advisor does not know how to read that supplier. Choose its sensors under Live price sensors.")
            return
        found, _ = detect([(e.platform, e.entity_id) for e in reg.entities.values() if e.platform == platform])
        incoming = {k: v for k, v in found.items() if k in SUPPLIER_KEYS}
        if CONF_IMPORT_RATE_SENSOR not in incoming and CONF_GAS_RATE_SENSOR not in incoming:
            connection.send_error(msg["id"], "no_sensors", "No rate sensors were found for that integration.")
            return
        incoming = {**{k: "" for k in SUPPLIER_KEYS}, **incoming}
    new, error = clean(dict(coordinator.entry.options), incoming, lambda v, d: _entity_ok(hass, v, d))
    if new is None:
        connection.send_error(msg["id"], "invalid", error)
        return
    hass.config_entries.async_update_entry(coordinator.entry, options=new)
    connection.send_result(msg["id"], {"saved": sorted(k for k, v in incoming.items() if v)})


ENERGY_ROLES = ((CONF_E_SOLAR, "solar"), (CONF_E_IMPORT, "import"), (CONF_E_EXPORT, "export"), (CONF_E_CHARGE, "charge"), (CONF_E_DISCHARGE, "discharge"))


@websocket_api.websocket_command({vol.Required("type"): "energy_advisor/solar"})
@websocket_api.async_response
async def ws_solar(hass, connection, msg):
    """The Solar and storage page: live power, and which sensors hold the energy totals. Manufacturer neutral: only the chosen sensors."""
    coordinator = next(iter(hass.data.get(DOMAIN, {}).values()), None)
    if coordinator is None:
        connection.send_error(msg["id"], "not_loaded", "Energy Advisor is not set up")
        return
    o = {**DEFAULTS, **coordinator.opts}

    def watts(key):
        eid = o.get(key)
        st = hass.states.get(eid) if eid else None
        if st is None or str(st.state).lower() in BAD:
            return None
        try:
            return pricing.to_watts(float(st.state), st.attributes.get("unit_of_measurement"))
        except (TypeError, ValueError):
            return None

    def number(key):
        eid = o.get(key)
        st = hass.states.get(eid) if eid else None
        try:
            return None if st is None or str(st.state).lower() in BAD else float(st.state)
        except (TypeError, ValueError):
            return None

    batt = watts(CONF_BATTERY_PSENSOR)
    if batt is not None and o.get(CONF_BATTERY_INVERT):
        batt = -batt
    cap_eid = o.get(CONF_BATTERY_CAP_SENSOR)
    cap = None
    if cap_eid and hass.states.get(cap_eid) is not None:
        try:
            cap = pricing.to_kwh(float(hass.states.get(cap_eid).state), hass.states.get(cap_eid).attributes.get("unit_of_measurement"))
        except (TypeError, ValueError):
            cap = None
    cap = cap or (o.get(CONF_BATTERY_KWH) or None)
    prefs = {}
    try:
        from homeassistant.components.energy.data import async_get_manager
        manager = await async_get_manager(hass)
        prefs = manager.data or {}
    except Exception:  # the Energy dashboard is optional
        prefs = {}
    dash = dashboard_counters(prefs)
    counters, where = {}, {}
    for key, role in ENERGY_ROLES:
        if o.get(key):
            counters[role], where[role] = [o[key]], "settings"
        elif dash[role]:
            counters[role], where[role] = dash[role], "energy dashboard"
    def label(eid):
        st = hass.states.get(eid)
        return (st.attributes.get("friendly_name") if st else None) or eid
    connection.send_result(msg["id"], {
        "live": {"solar_w": watts(CONF_SOLAR_POWER), "house_w": watts(CONF_HOUSE_POWER), "grid_w": watts(CONF_GRID_POWER),
                 "battery_w": batt, "soc": number(CONF_BATTERY_SOC), "capacity_kwh": cap, "reserve_pct": o.get(CONF_BATTERY_RESERVE),
                 "battery": bool(o.get(CONF_BATTERY) or o.get(CONF_BATTERY_SOC) or o.get(CONF_BATTERY_PSENSOR))},
        "power": {"solar": o.get(CONF_SOLAR_POWER), "house": o.get(CONF_HOUSE_POWER), "grid": o.get(CONF_GRID_POWER), "battery": o.get(CONF_BATTERY_PSENSOR),
                  "soc": o.get(CONF_BATTERY_SOC), "battery_inverted": bool(o.get(CONF_BATTERY_INVERT))},
        "counters": counters, "counter_source": where,
        "counter_names": {e: label(e) for ids in counters.values() for e in ids},
    })
