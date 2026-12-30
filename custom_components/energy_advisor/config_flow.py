"""Config flow: tariff, gas, battery and meters. One instance only."""
from __future__ import annotations

import voluptuous as vol
from homeassistant import config_entries
from homeassistant.helpers import entity_registry as er, selector as sel

from .detect import detect

from .const import *

SOURCE_KEYS = [CONF_IMPORT_RATE_SENSOR, CONF_OFFPEAK_SENSOR, CONF_EXPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR, CONF_RATES_SENSOR]
TARIFF_KEYS = [CONF_RATE_DAY, CONF_RATE_NIGHT, CONF_NIGHT_START, CONF_NIGHT_END, CONF_RATE_PEAK, CONF_PEAK_START, CONF_PEAK_END, CONF_RATE_EXPORT, CONF_GAS_PRICE, CONF_CHEAP_BELOW, CONF_EXPENSIVE_ABOVE]
BATTERY_KEYS = [CONF_BATTERY, CONF_BATTERY_SOC, CONF_BATTERY_PSENSOR, CONF_BATTERY_INVERT, CONF_BATTERY_CAP_SENSOR, CONF_BATTERY_KWH, CONF_BATTERY_MAX_KW, CONF_BATTERY_RT, CONF_BATTERY_RESERVE, CONF_TYPICAL_LOAD_W]
SOLAR_KEYS = [CONF_SOLAR_POWER, CONF_HOUSE_POWER, CONF_GRID_POWER, CONF_IMPORT_LIMIT_KW]
USAGE_KEYS = [CONF_GAS_METER, CONF_ELEC_METER]


def _num(lo, hi, step, unit):
    return sel.NumberSelector(sel.NumberSelectorConfig(min=lo, max=hi, step=step, unit_of_measurement=unit, mode=sel.NumberSelectorMode.BOX))


def _opt(o, key):
    return vol.Optional(key, description={"suggested_value": o.get(key)}) if o.get(key) else vol.Optional(key)


def _merge(base, user_input, keys):
    """Replace one group of settings. Optional entity fields left empty become unset."""
    out = {k: v for k, v in base.items() if k not in keys}
    out.update({k: v for k, v in user_input.items() if k in keys and v not in (None, "")})
    return out


def _sources_schema(o):
    return vol.Schema({
        _opt(o, CONF_IMPORT_RATE_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor")),
        _opt(o, CONF_OFFPEAK_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="binary_sensor")),
        _opt(o, CONF_EXPORT_RATE_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor")),
        _opt(o, CONF_GAS_RATE_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor")),
        _opt(o, CONF_RATES_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain=["event", "sensor"])),
    })


def _tariff_schema(o):
    o = {**DEFAULTS, **o}
    return vol.Schema({
        vol.Required(CONF_RATE_DAY, default=o[CONF_RATE_DAY]): _num(0, 200, 0.01, "p/kWh"),
        vol.Required(CONF_RATE_NIGHT, default=o[CONF_RATE_NIGHT]): _num(0, 200, 0.01, "p/kWh"),
        vol.Required(CONF_NIGHT_START, default=o[CONF_NIGHT_START]): sel.TimeSelector(),
        vol.Required(CONF_NIGHT_END, default=o[CONF_NIGHT_END]): sel.TimeSelector(),
        vol.Required(CONF_RATE_PEAK, default=o[CONF_RATE_PEAK]): _num(0, 200, 0.01, "p/kWh"),
        vol.Required(CONF_PEAK_START, default=o[CONF_PEAK_START]): sel.TimeSelector(),
        vol.Required(CONF_PEAK_END, default=o[CONF_PEAK_END]): sel.TimeSelector(),
        vol.Required(CONF_RATE_EXPORT, default=o[CONF_RATE_EXPORT]): _num(0, 100, 0.01, "p/kWh"),
        vol.Required(CONF_GAS_PRICE, default=o[CONF_GAS_PRICE]): _num(0, 100, 0.01, "p/kWh"),
        vol.Required(CONF_CHEAP_BELOW, default=o[CONF_CHEAP_BELOW]): _num(0, 200, 0.5, "p/kWh"),
        vol.Required(CONF_EXPENSIVE_ABOVE, default=o[CONF_EXPENSIVE_ABOVE]): _num(0, 200, 0.5, "p/kWh"),
    })


def _battery_schema(o):
    o = {**DEFAULTS, **o}
    return vol.Schema({
        vol.Required(CONF_BATTERY, default=o[CONF_BATTERY]): sel.BooleanSelector(),
        _opt(o, CONF_BATTERY_SOC): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="battery")),
        _opt(o, CONF_BATTERY_PSENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="power")),
        vol.Required(CONF_BATTERY_INVERT, default=o[CONF_BATTERY_INVERT]): sel.BooleanSelector(),
        _opt(o, CONF_BATTERY_CAP_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="energy_storage")),
        vol.Required(CONF_BATTERY_KWH, default=o[CONF_BATTERY_KWH]): _num(0, 100, 0.1, "kWh"),
        vol.Required(CONF_BATTERY_MAX_KW, default=o[CONF_BATTERY_MAX_KW]): _num(0, 50, 0.1, "kW"),
        vol.Required(CONF_BATTERY_RT, default=o[CONF_BATTERY_RT]): _num(50, 100, 1, "%"),
        vol.Required(CONF_BATTERY_RESERVE, default=o[CONF_BATTERY_RESERVE]): _num(0, 100, 1, "%"),
        vol.Required(CONF_TYPICAL_LOAD_W, default=o[CONF_TYPICAL_LOAD_W]): _num(50, 10000, 10, "W"),
    })


def _solar_schema(o):
    o = {**DEFAULTS, **o}
    return vol.Schema({
        _opt(o, CONF_SOLAR_POWER): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="power")),
        _opt(o, CONF_HOUSE_POWER): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="power")),
        _opt(o, CONF_GRID_POWER): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="power")),
        vol.Required(CONF_IMPORT_LIMIT_KW, default=o[CONF_IMPORT_LIMIT_KW]): _num(1, 100, 0.5, "kW"),
    })


def _usage_schema(o):
    return vol.Schema({
        _opt(o, CONF_GAS_METER): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="energy")),
        _opt(o, CONF_ELEC_METER): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="energy")),
    })


STEPS = {"sources": (SOURCE_KEYS, _sources_schema), "tariff": (TARIFF_KEYS, _tariff_schema), "battery": (BATTERY_KEYS, _battery_schema),
         "solar": (SOLAR_KEYS, _solar_schema), "usage": (USAGE_KEYS, _usage_schema)}
ORDER = ["sources", "tariff", "battery", "solar", "usage"]


class EnergyAdvisorFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        self._opts = dict(DEFAULTS)
        reg = er.async_get(self.hass)
        self._found_opts, found = detect((e.platform, e.entity_id) for e in reg.entities.values() if not e.disabled_by)
        if not self._found_opts:
            return await self.async_step_sources()
        summary = ", ".join(found) or "your sensors"
        return self.async_show_menu(step_id="start", menu_options=["use_found", "sources"], description_placeholders={"found": summary})

    async def async_step_use_found(self, user_input=None):
        opts = {**self._opts, **self._found_opts}
        return self.async_create_entry(title="Energy Advisor", data={}, options=opts)

    async def _step(self, name, user_input):
        keys, schema = STEPS[name]
        if user_input is not None:
            self._opts = _merge(self._opts, user_input, keys)
            nxt = ORDER.index(name) + 1
            if nxt < len(ORDER):
                return await getattr(self, f"async_step_{ORDER[nxt]}")()
            return self.async_create_entry(title="Energy Advisor", data={}, options=self._opts)
        return self.async_show_form(step_id=name, data_schema=schema(self._opts))

    async def async_step_sources(self, user_input=None):
        return await self._step("sources", user_input)

    async def async_step_tariff(self, user_input=None):
        return await self._step("tariff", user_input)

    async def async_step_battery(self, user_input=None):
        return await self._step("battery", user_input)

    async def async_step_solar(self, user_input=None):
        return await self._step("solar", user_input)

    async def async_step_usage(self, user_input=None):
        return await self._step("usage", user_input)

    @staticmethod
    def async_get_options_flow(entry):
        return OptionsFlow()


class OptionsFlow(config_entries.OptionsFlow):
    async def async_step_init(self, user_input=None):
        return self.async_show_menu(step_id="init", menu_options=ORDER)

    async def _step(self, name, user_input):
        keys, schema = STEPS[name]
        o = dict(self.config_entry.options)
        if user_input is not None:
            return self.async_create_entry(data=_merge(o, user_input, keys))
        return self.async_show_form(step_id=name, data_schema=schema(o))

    async def async_step_sources(self, user_input=None):
        return await self._step("sources", user_input)

    async def async_step_tariff(self, user_input=None):
        return await self._step("tariff", user_input)

    async def async_step_battery(self, user_input=None):
        return await self._step("battery", user_input)

    async def async_step_solar(self, user_input=None):
        return await self._step("solar", user_input)

    async def async_step_usage(self, user_input=None):
        return await self._step("usage", user_input)
