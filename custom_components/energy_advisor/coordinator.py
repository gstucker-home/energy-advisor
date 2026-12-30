"""Reads the sensors the user chose, converts units, and recomputes the advice. Reads only; it never changes anything."""
from __future__ import annotations

import logging
from datetime import timedelta

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from . import pricing
from .const import *

_LOGGER = logging.getLogger(__name__)
BAD = ("unknown", "unavailable", "none", "")

SOURCE_KEYS = [
    CONF_IMPORT_RATE_SENSOR, CONF_OFFPEAK_SENSOR, CONF_EXPORT_RATE_SENSOR, CONF_GAS_RATE_SENSOR,
    CONF_BATTERY_SOC, CONF_BATTERY_PSENSOR, CONF_BATTERY_CAP_SENSOR, CONF_BATTERY_MAX_SENSOR, CONF_SOLAR_POWER, CONF_HOUSE_POWER, CONF_GRID_POWER,
    CONF_GAS_METER, CONF_ELEC_METER,
]


class AdvisorCoordinator(DataUpdateCoordinator[dict]):
    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        super().__init__(hass, _LOGGER, name=DOMAIN, update_interval=timedelta(seconds=60))
        self.entry = entry
        self.sched_entity: str | None = None  # the schedule entity in use, chosen or found
        self._last_good: tuple | None = None   # (time, the cheap-power figures) of the last complete reading
        self.slots: list = []                # [(start, end, pence)] from the rates schedule, empty when none is chosen

    @property
    def opts(self) -> dict:
        """The settings in use. With a rates schedule, its cheapest and dearest rates replace the typed night and day rates."""
        o = {**DEFAULTS, **self.entry.options}
        if self.slots:
            prices = [s[2] for s in self.slots]
            o[CONF_RATE_NIGHT], o[CONF_RATE_DAY] = min(prices), max(prices)
        eid = self.entry.options.get(CONF_BATTERY_MAX_SENSOR)  # the inverter's own maximum, when it reports one
        st = self.hass.states.get(eid) if eid else None
        if st is not None and str(st.state).lower() not in BAD:
            try:
                watts = pricing.to_watts(float(st.state), st.attributes.get("unit_of_measurement"))
            except (TypeError, ValueError):
                watts = None
            if watts and watts > 0:
                o[CONF_BATTERY_MAX_KW] = watts / 1000
        return o

    @callback
    def async_listen(self) -> None:
        """Recompute when a chosen sensor changes; the one-minute timer covers the clock (night window, protected charge)."""
        watched = [self.opts[k] for k in SOURCE_KEYS if self.opts.get(k)]
        if self.opts.get(CONF_RATES_SENSOR):
            self.sched_entity = self.opts[CONF_RATES_SENSOR]
            watched += [e for e in self._schedule_ids() if e not in watched]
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

    @staticmethod
    def _when(x):
        return x if hasattr(x, "year") else dt_util.parse_datetime(str(x))

    def _slots_of(self, eid: str) -> list:
        st = self.hass.states.get(eid)
        return pricing.parse_slots(dict(st.attributes), self._when) if st else []

    def _find_schedule(self, import_rate_p: float | None) -> str | None:
        """The rates schedule when none is chosen: among the entities of the same integration as the import-rate sensor, the one with a list of
        rate slots whose price right now is the import rate. Nothing is guessed from names, so it works for any supplier. None when no entity
        or more than one qualifies."""
        imp = self.opts.get(CONF_IMPORT_RATE_SENSOR)
        reg = er.async_get(self.hass)
        entry = reg.async_get(imp) if imp else None
        if entry is None or entry.config_entry_id is None or import_rate_p is None:
            return None
        now, hits = dt_util.now(), []
        for e in er.async_entries_for_config_entry(reg, entry.config_entry_id):
            if e.entity_id == imp:
                continue
            slots = self._slots_of(e.entity_id)
            current = pricing.schedule_now(slots, now) if slots else None
            if current is None:
                continue
            f = pricing.schedule_factor([s[2] for s in slots], current, import_rate_p)
            if abs(current * f - import_rate_p) < 0.01:
                hits.append(e.entity_id)
        return hits[0] if len(hits) == 1 else None

    def _schedule_ids(self) -> list[str]:
        """The schedule entity, plus tomorrow's when the integration publishes it as a separate entity beside it (Octopus: next_day_rates)."""
        eid = self.sched_entity
        if not eid:
            return []
        ids = [eid]
        if eid.endswith("current_day_rates"):
            ids.append(eid[: -len("current_day_rates")] + "next_day_rates")
        return ids

    def _read_schedule(self, import_rate_p: float | None) -> list:
        """Every rate slot the supplier lists, as (start, end, pence). The values carry no unit, so it is taken from the import-rate sensor."""
        chosen, kept = self.opts.get(CONF_RATES_SENSOR), self.sched_entity
        if chosen:
            self.sched_entity = chosen
        elif kept and pricing.schedule_now(self._slots_of(kept), dt_util.now()) is not None:
            self.sched_entity = kept            # found earlier and still listing the current slot: no need to search again
        else:
            self.sched_entity = self._find_schedule(import_rate_p)
        found: dict = {}
        for eid in self._schedule_ids():
            for s, e, v in self._slots_of(eid):
                found[s] = (s, e, v)
        raw = [found[k] for k in sorted(found)]
        if not raw:
            return []
        factor = pricing.schedule_factor([s[2] for s in raw], pricing.schedule_now(raw, dt_util.now()), import_rate_p)
        return [(s, e, round(v * factor, 4)) for s, e, v in raw]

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
            schedule=self.slots or None,
        )

    async def _async_update_data(self) -> dict:
        self.slots = self._read_schedule(self._number(CONF_IMPORT_RATE_SENSOR, pricing.to_pence))
        r = self.readings()
        data = pricing.snapshot(dt_util.now(), self.opts, r)
        needed = {CONF_SOLAR_POWER: r.solar_w, CONF_HOUSE_POWER: r.house_w}
        if self.opts.get(CONF_BATTERY):
            needed[CONF_BATTERY_SOC] = r.soc
        missing = [k for k, v in needed.items() if self.opts.get(k) and v is None]      # chosen, but not reporting
        now = dt_util.utcnow()
        if not missing:
            self._last_good = (now, {k: data.get(k) for k in pricing.CHEAP_KEYS})
        pricing.hold_or_blank(data, self._last_good[1] if self._last_good else None,
                              (now - self._last_good[0]).total_seconds() if self._last_good else None, missing)
        data["battery_soc"] = r.soc
        data["raw"] = {"soc": r.soc, "battery_w": r.battery_w, "solar_w": r.solar_w, "house_w": r.house_w, "grid_w": r.grid_w,
                       "capacity_kwh": pricing.capacity_kwh(self.opts, r) or None,
                       "periods": self._periods(), "rate_min": min((s[2] for s in self.slots), default=None),
                       "rate_max": max((s[2] for s in self.slots), default=None)}  # for the panel; not published as entities
        for key, conf in (("gas_yesterday", CONF_GAS_METER), ("electricity_yesterday", CONF_ELEC_METER)):
            v = self._number(conf, pricing.to_kwh)
            data[key] = None if v is None else round(v, 3)
        return data

    def _periods(self) -> list:
        """Today's rate periods as [start minute, end minute, pence] in Home Assistant's local time, for the page."""
        if not self.slots:
            return []
        midnight = dt_util.start_of_local_day()
        end_of_day = midnight + timedelta(days=1)
        out = []
        for start, end, p in pricing.merge_periods(self.slots):
            if end <= midnight or start >= end_of_day:
                continue
            a, b = max(start, midnight), min(end, end_of_day)
            out.append([round((a - midnight).total_seconds() / 60), round((b - midnight).total_seconds() / 60), round(p, 4)])
        return out
