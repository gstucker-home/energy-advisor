"""Config flow: tariff, gas, battery and meters. One instance only."""
from __future__ import annotations

import voluptuous as vol
from homeassistant import config_entries
from homeassistant.helpers import entity_registry as er, selector as sel

from .detect import candidates, detect

from .const import *

SOURCE_KEYS = [CONF_IMPORT_RATE_SENSOR, CONF_OFFPEAK_SENSOR, CONF_EXPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR, CONF_RATES_SENSOR]
TARIFF_KEYS = [CONF_RATE_DAY, CONF_RATE_NIGHT, CONF_NIGHT_START, CONF_NIGHT_END, CONF_RATE_PEAK, CONF_PEAK_START, CONF_PEAK_END, CONF_RATE_EXPORT, CONF_GAS_PRICE, CONF_CHEAP_BELOW, CONF_EXPENSIVE_ABOVE]
BATTERY_KEYS = [CONF_BATTERY, CONF_BATTERY_SOC, CONF_BATTERY_PSENSOR, CONF_BATTERY_INVERT, CONF_BATTERY_CAP_SENSOR, CONF_BATTERY_KWH, CONF_BATTERY_MAX_SENSOR, CONF_BATTERY_MAX_KW, CONF_BATTERY_RT, CONF_BATTERY_RESERVE, CONF_TYPICAL_LOAD_W]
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
        _opt(o, CONF_BATTERY_MAX_SENSOR): sel.EntitySelector(sel.EntitySelectorConfig(domain="sensor", device_class="power")),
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


async def _gather(hass):
    """Collect entity facts and the Energy dashboard's choices, then run the pure detection."""
    reg = er.async_get(hass)
    items = []
    for e in reg.entities.values():
        if e.disabled_by:
            continue
        st = hass.states.get(e.entity_id)
        a = st.attributes if st else {}
        items.append({"entity_id": e.entity_id, "platform": e.platform, "device_class": a.get("device_class") or e.device_class or e.original_device_class,
                      "unit": a.get("unit_of_measurement")})
    energy = {"entities": []}
    try:
        from homeassistant.components.energy.data import async_get_manager
        data = (await async_get_manager(hass)).data or {}
        for src in data.get("energy_sources", []):
            if src.get("type") == "grid":
                for f in src.get("flow_from", []):
                    energy["entities"].append(f.get("stat_energy_from"))
                    energy.setdefault("import_price", f.get("entity_energy_price"))
                for f in src.get("flow_to", []):
                    energy["entities"].append(f.get("stat_energy_to"))
                    energy.setdefault("export_price", f.get("entity_energy_price"))
            elif src.get("type") in ("solar", "battery"):
                energy["entities"] += [src.get("stat_energy_from"), src.get("stat_energy_to")]
            elif src.get("type") == "gas":
                energy.setdefault("gas_price", src.get("entity_energy_price"))
        energy["entities"] = [x for x in energy["entities"] if x]
    except Exception:  # Energy dashboard not set up: fine
        pass
    known, found = detect((i["platform"], i["entity_id"]) for i in items)
    generic, lists = candidates(items, energy)
    lists = {k: list(v) for k, v in lists.items()}
    for k, eid in known.items():
        if isinstance(eid, str) and "." in eid and k != CONF_BATTERY:
            lists.setdefault(k, [])
            if eid not in lists[k]:
                lists[k].append(eid)
    return {**generic, **known}, found, lists


LABELS = {CONF_IMPORT_RATE_SENSOR: "Import rate", CONF_EXPORT_RATE_SENSOR: "Export rate", CONF_GAS_RATE_SENSOR: "Gas rate", CONF_OFFPEAK_SENSOR: "Low-rate (off-peak) flag",
          CONF_RATES_SENSOR: "Rates schedule", CONF_SOLAR_POWER: "Solar power", CONF_HOUSE_POWER: "House power", CONF_GRID_POWER: "Grid power",
          CONF_BATTERY_SOC: "Battery charge", CONF_BATTERY_PSENSOR: "Battery power", CONF_BATTERY_CAP_SENSOR: "Battery capacity", CONF_BATTERY_MAX_SENSOR: "Battery maximum output",
          CONF_GAS_METER: "Gas used yesterday", CONF_ELEC_METER: "Electricity used yesterday"}


def _summary(hass, opts):
    lines = []
    for k, label in LABELS.items():
        eid = opts.get(k)
        if eid:
            st = hass.states.get(eid)
            name = st.attributes.get("friendly_name", eid) if st else eid
            lines.append(f"- **{label}:** {name}")
    return "\n".join(lines) or "- nothing yet; choose your sensors on the Energy Advisor page"


STEPS = {"sources": (SOURCE_KEYS, _sources_schema), "tariff": (TARIFF_KEYS, _tariff_schema), "battery": (BATTERY_KEYS, _battery_schema),
         "solar": (SOLAR_KEYS, _solar_schema), "usage": (USAGE_KEYS, _usage_schema)}
ORDER = ["sources", "tariff", "battery", "solar", "usage"]


class EnergyAdvisorFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        self._opts = dict(DEFAULTS)
        self._found_opts, found, self._lists = await _gather(self.hass)
        if not self._found_opts:
            return await self.async_step_sources()
        self._summary = ", ".join(found) if found else "matching sensors"
        self._menu = ["use_found", "review", "sources"] if found else ["review", "sources"]
        return await self.async_step_start()

    async def async_step_start(self, user_input=None):
        return self.async_show_menu(step_id="start", menu_options=self._menu, description_placeholders={"found": self._summary})

    async def async_step_review(self, user_input=None):
        """One page with a short list for each field, the best guess already chosen."""
        keys = [k for k in self._lists if self._lists[k]]
        if user_input is not None:
            opts = _merge({**self._opts, **self._found_opts}, user_input, keys)
            opts[CONF_BATTERY] = bool(opts.get(CONF_BATTERY_SOC))
            self._final = opts
            return await self.async_step_done()
        fields = {}
        for k in keys:
            ids = self._lists[k]
            if not ids:
                continue
            cur = self._found_opts.get(k)
            key = vol.Optional(k, description={"suggested_value": cur}) if cur else vol.Optional(k)
            fields[key] = sel.EntitySelector(sel.EntitySelectorConfig(include_entities=ids))
        return self.async_show_form(step_id="review", data_schema=vol.Schema(fields))

    async def async_step_use_found(self, user_input=None):
        self._final = {**self._opts, **self._found_opts}
        return await self.async_step_done()

    def _needs_max(self) -> bool:
        """A battery was found but nothing says how much it can output, and Energy Advisor will not guess."""
        o = self._final
        return bool(o.get(CONF_BATTERY)) and not o.get(CONF_BATTERY_MAX_SENSOR) and float(o.get(CONF_BATTERY_MAX_KW) or 0) <= 0

    async def async_step_done(self, user_input=None):
        """Closing page: lists what was set up, and asks for the battery's maximum output when it cannot be found. Submitting creates the entry."""
        need = self._needs_max()
        if user_input is not None:
            if need:
                self._final[CONF_BATTERY_MAX_KW] = float(user_input[CONF_BATTERY_MAX_KW])
            return self.async_create_entry(title="Energy Advisor", data={}, options=self._final)
        schema = vol.Schema({vol.Required(CONF_BATTERY_MAX_KW): _num(0.1, 50, 0.1, "kW")}) if need else vol.Schema({})
        note = ("\n\n**Battery:** I could not find how much power your battery can output. Enter your inverter's maximum output in kW (it is on the inverter's label or in its manual). Without it the battery would count as zero cheap power.") if need else ""
        return self.async_show_form(step_id="done", data_schema=schema, description_placeholders={"summary": _summary(self.hass, self._final), "battery_note": note})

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
