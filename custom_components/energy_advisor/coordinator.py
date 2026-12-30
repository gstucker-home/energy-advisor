"""Reads the sensors the user chose, converts units, and recomputes the advice. Reads only; it never changes anything."""
from __future__ import annotations

import logging
from datetime import timedelta

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from . import pricing
from .const import *

_LOGGER = logging.getLogger(__name__)
BAD = ("unknown", "unavailable", "none", "")

SOURCE_KEYS = [
    CONF_IMPORT_RATE_SENSOR, CONF_OFFPEAK_SENSOR, CONF_EXPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR,
    CONF_BATTERY_SOC, CONF_BATTERY_PSENSOR, CONF_BATTERY_CAP_SENSOR, CONF_SOLAR_POWER, CONF_HOUSE_POWER, CONF_GRID_POWER,
    CONF_GAS_METER, CONF_ELEC_METER,
]


class AdvisorCoordinator(DataUpdateCoordinator[dict]):
    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        super().__init__(hass, _LOGGER, name=DOMAIN, update_interval=timedelta(seconds=60))
        self.entry = entry
        self._store = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}.learned")
        self.learned: dict = {}

    async def async_load_learned(self) -> None:
        self.learned = (await self._store.async_load()) or {}

    @property
    def opts(self) -> dict:
        """The settings in use. With a live supplier rate, the day and night rates last seen from it replace the typed ones."""
        o = {**DEFAULTS, **self.entry.options}
        if o.get(CONF_IMPORT_RATE_SENSOR):
            if self.learned.get("night") is not None:
                o[CONF_RATE_NIGHT] = self.learned["night"]
            if self.learned.get("day") is not None:
                o[CONF_RATE_DAY] = self.learned["day"]
        return o

    def _learn(self, r: pricing.Readings) -> None:
        """Remember what the supplier charges in the cheap window and outside it. Needs both the live rate and the supplier's own off-peak flag."""
        if r.import_rate_p is None or r.off_peak is None or r.import_rate_p <= 0:
            return
        key = "night" if r.off_peak else "day"
        value = round(r.import_rate_p, 3)
        if self.learned.get(key) != value:
            self.learned[key] = value
            self._store.async_delay_save(lambda: self.learned, 10)

    @callback
    def async_listen(self) -> None:
        """Recompute when a chosen sensor changes; the one-minute timer covers the clock (night window, protected charge)."""
        watched = [self.opts[k] for k in SOURCE_KEYS if self.opts.get(k)]
        if watched:
            @callback
            def _changed(_: Event) -> None:
                self.hass.async_create_task(self.async_request_refresh())
            self.entry.async_on_unload(async_track_state_change_event(self.hass, watched, _changed))

    # ---- reading ----------------------------------------------------------------------------
    def _state(self, key: str):
        eid = self.opts.get(key)
        st = self.hass.states.get(eid) if eid else None
        if st is None or str(st.state).lower() in BAD:
            return None
        return st

    def _number(self, key: str, convert=None) -> float | None:
        """A chosen sensor's value, converted from its own unit. None when unset, unavailable, or the unit is not understood."""
        st = self._state(key)
        if st is None:
            return None
        try:
            value = float(st.state)
        except (TypeError, ValueError):
            return None
        if convert is None:
            return value
        return convert(value, st.attributes.get("unit_of_measurement"))

    def _flag(self, key: str) -> bool | None:
        st = self._state(key)
        if st is None:
            return None
        return {"on": True, "off": False}.get(str(st.state).lower())

    def readings(self) -> pricing.Readings:
        batt_w = self._number(CONF_BATTERY_PSENSOR, pricing.to_watts)
        if batt_w is not None and self.opts.get(CONF_BATTERY_INVERT):
            batt_w = -batt_w
        return pricing.Readings(
            import_rate_p=self._number(CONF_IMPORT_RATE_SENSOR, pricing.to_pence),
            off_peak=self._flag(CONF_OFFPEAK_SENSOR),
            export_rate_p=self._number(CONF_EXPORT_RATE_SENSOR, pricing.to_pence),
            gas_rate_p=self._number(CONF_GAS_RATE_SENSOR, pricing.to_pence),
            soc=self._number(CONF_BATTERY_SOC),
            battery_w=batt_w,
            capacity_kwh=self._number(CONF_BATTERY_CAP_SENSOR, pricing.to_kwh),
            solar_w=self._number(CONF_SOLAR_POWER, pricing.to_watts),
            house_w=self._number(CONF_HOUSE_POWER, pricing.to_watts),
            grid_w=self._number(CONF_GRID_POWER, pricing.to_watts),
        )

    async def _async_update_data(self) -> dict:
        r = self.readings()
        self._learn(r)
        data = pricing.snapshot(dt_util.now(), self.opts, r)
        data["battery_soc"] = r.soc
        data["raw"] = {"soc": r.soc, "battery_w": r.battery_w, "solar_w": r.solar_w, "house_w": r.house_w, "grid_w": r.grid_w,
                       "capacity_kwh": pricing.capacity_kwh(self.opts, r) or None,
                       "learned_day": self.learned.get("day"), "learned_night": self.learned.get("night")}  # for the panel; not published as entities
        for key, conf in (("gas_yesterday", CONF_GAS_METER), ("electricity_yesterday", CONF_ELEC_METER)):
            v = self._number(conf, pricing.to_kwh)
            data[key] = None if v is None else round(v, 3)
        return data
