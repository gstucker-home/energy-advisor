"""Tariff, battery and headroom maths. Pure functions, no Home Assistant imports.

This module only describes the situation. It never decides what a device should do.

The question this answers: how much cheap power is there right now, and how much of it is still unused?
Cheap power is the grid during the cheap window, otherwise solar plus whatever the battery can give
without eating the charge needed to get through to the next cheap window."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from .const import *


@dataclass
class Readings:
    """Live values. None means the sensor is not set up or not available."""
    import_rate_p: float | None = None    # pence per kWh, already converted from GBP
    off_peak: bool | None = None
    export_rate_p: float | None = None
    gas_rate_p: float | None = None
    soc: float | None = None              # percent
    battery_w: float | None = None        # positive = discharging
    capacity_kwh: float | None = None
    solar_w: float | None = None
    house_w: float | None = None          # excludes battery charging
    grid_w: float | None = None
    schedule: list | None = None          # [(start, end, pence)] aware datetimes, sorted: every known rate slot


def to_pence(value: float, unit: str | None) -> float | None:
    """A rate to pence (or cents) per kWh, from the sensor's own unit: GBP/kWh, EUR/kWh, p/kWh, ct/kWh, GBP/MWh...
    None when the unit is missing or not a per-energy price, so the caller falls back to the typed rate rather than guess."""
    u = (unit or "").lower().replace(" ", "")
    if "/" not in u:
        return None
    money, per = u.split("/", 1)
    scale = {"kwh": 1.0, "mwh": 0.001, "wh": 1000.0}.get(per)
    if scale is None:
        return None
    minor = money in ("p", "pence", "c", "ct", "cent", "cents", "ore", "p.")
    return float(value) * scale * (1.0 if minor else 100.0)


def to_watts(value: float, unit: str | None) -> float | None:
    f = {"w": 1.0, "kw": 1000.0, "mw": 1e6}.get((unit or "").lower().replace(" ", ""))
    return None if f is None else float(value) * f


def to_kwh(value: float, unit: str | None) -> float | None:
    f = {"kwh": 1.0, "wh": 0.001, "mwh": 1000.0}.get((unit or "").lower().replace(" ", ""))
    return None if f is None else float(value) * f


def parse_minutes(text: str) -> int:
    parts = str(text).split(":")
    return int(parts[0]) * 60 + int(parts[1])


def in_window(now: datetime, start: str, end: str) -> bool:
    """True between start and end, wrapping past midnight. An empty window (start == end) is never true."""
    n, a, b = now.hour * 60 + now.minute, parse_minutes(start), parse_minutes(end)
    if a == b:
        return False
    return a <= n < b if a < b else (n >= a or n < b)


def hours_until_cheap(now: datetime, o: dict, r: Readings | None = None) -> float:
    """Hours until the next cheap (night) window starts; 0 while it is on."""
    o = {**DEFAULTS, **o}
    if r is not None and r.off_peak is not None:
        if r.off_peak:
            return 0.0
    elif not (r is not None and r.schedule) and in_window(now, o[CONF_NIGHT_START], o[CONF_NIGHT_END]):
        return 0.0
    if r is not None and r.schedule:  # the supplier's own list of rates: the next slot at or below the cheap price
        cheap = float(o[CONF_CHEAP_BELOW])
        for start, end, p in r.schedule:
            if p <= cheap and end > now:
                return max(0.0, (start - now).total_seconds() / 3600.0)
    n, start = now.hour * 60 + now.minute, parse_minutes(o[CONF_NIGHT_START])
    return ((start - n) % 1440) / 60.0


_START, _END = ("start", "start_time", "from", "starts_at", "startsAt"), ("end", "end_time", "till", "to", "ends_at", "endsAt")
_VALUE = ("value_inc_vat", "value", "price", "per_kwh", "rate", "total")


def parse_slots(attrs: dict, parse) -> list:
    """Rate slots found in an entity's attributes, whatever the supplier calls them: every list of items that have a start, an end and a price
    (Octopus 'rates', Nordpool 'raw_today' and 'raw_tomorrow', Amber 'forecasts'...). [(start, end, value)] sorted and without repeats.
    `parse` turns a start or end (text or datetime) into an aware datetime, or None. Values are left in the supplier's own unit."""
    found: dict = {}
    for val in (attrs or {}).values():
        if not isinstance(val, (list, tuple)):
            continue
        for item in val:
            if not isinstance(item, dict):
                continue
            s = next((item[k] for k in _START if k in item), None)
            e = next((item[k] for k in _END if k in item), None)
            v = next((item[k] for k in _VALUE if k in item and not isinstance(item[k], (dict, list))), None)
            if s is None or e is None or v is None:
                continue
            try:
                start, end, value = parse(s), parse(e), float(v)
            except (TypeError, ValueError):
                continue
            if start and end and end > start:
                found[start] = (start, end, value)
    return [found[k] for k in sorted(found)]


def schedule_factor(slot_values: list[float], now_value: float | None, import_rate_p: float | None) -> float:
    """Pence per unit of a schedule's values. The schedule has no unit of its own, so use the import-rate sensor (which has one):
    pick 100 (values in pounds) or 1 (already pence) so the slot for right now matches it. Without a sensor, values under 5 are pounds."""
    if now_value and import_rate_p:
        return min((1.0, 100.0), key=lambda f: abs(now_value * f - import_rate_p))
    return 100.0 if slot_values and max(slot_values) < 5 else 1.0


def merge_periods(slots: list) -> list:
    """Neighbouring slots with the same price joined into one period: [(start, end, pence)]."""
    out: list = []
    for start, end, p in sorted(slots, key=lambda s: s[0]):
        if out and abs(out[-1][2] - p) < 1e-6 and out[-1][1] >= start:
            out[-1] = (out[-1][0], max(out[-1][1], end), out[-1][2])
        else:
            out.append((start, end, p))
    return out


def schedule_now(slots: list, now: datetime) -> float | None:
    for start, end, p in slots:
        if start <= now < end:
            return p
    return None


def tariff(now: datetime, o: dict, r: Readings | None = None) -> tuple[float, str]:
    """Import price now and its band: 'night', 'day' or 'peak'. Live sensors win over typed rates."""
    o, r = {**DEFAULTS, **o}, r or Readings()
    cheap = r.off_peak if r.off_peak is not None else in_window(now, o[CONF_NIGHT_START], o[CONF_NIGHT_END])
    if cheap:
        band = "night"
    elif float(o[CONF_RATE_PEAK]) > 0 and in_window(now, o[CONF_PEAK_START], o[CONF_PEAK_END]):
        band = "peak"
    else:
        band = "day"
    if r.import_rate_p is not None:
        return r.import_rate_p, band
    return float({"night": o[CONF_RATE_NIGHT], "peak": o[CONF_RATE_PEAK], "day": o[CONF_RATE_DAY]}[band]), band


def export_price(o: dict, r: Readings | None = None) -> float:
    """What a solar kWh is worth: the export rate, because that is what it earns if not used."""
    r = r or Readings()
    return r.export_rate_p if r.export_rate_p is not None else float({**DEFAULTS, **o}[CONF_RATE_EXPORT])


def gas_price(o: dict, r: Readings | None = None) -> float:
    r = r or Readings()
    return r.gas_rate_p if r.gas_rate_p is not None else float({**DEFAULTS, **o}[CONF_GAS_PRICE])


def capacity_kwh(o: dict, r: Readings) -> float:
    return r.capacity_kwh if r.capacity_kwh else float({**DEFAULTS, **o}[CONF_BATTERY_KWH])


def battery_price(o: dict) -> float:
    """Pence per kWh from the battery: charged at the night rate, less the round-trip loss."""
    o = {**DEFAULTS, **o}
    return float(o[CONF_RATE_NIGHT]) / (float(o[CONF_BATTERY_RT]) / 100.0)


def protect_soc(now: datetime, o: dict, r: Readings) -> float:
    """Charge (percent) that optional loads must leave in the battery: the reserve, plus enough to run the
    house on typical load until cheap power returns. Solar is ignored, so this errs on the side of keeping charge."""
    o = {**DEFAULTS, **o}
    reserve = float(o[CONF_BATTERY_RESERVE])
    cap = capacity_kwh(o, r)
    if cap <= 0:
        return reserve
    need_kwh = float(o[CONF_TYPICAL_LOAD_W]) / 1000.0 * hours_until_cheap(now, o, r)
    return min(100.0, reserve + need_kwh / cap * 100.0)


def battery_out_w(o: dict) -> float:
    kw = float({**DEFAULTS, **o}[CONF_BATTERY_MAX_KW])
    return kw * 1000 if kw > 0 else 0.0  # unknown maximum: count nothing rather than guess


def snapshot(now: datetime, o: dict, r: Readings) -> dict:
    """Everything the entities publish, in one dict."""
    o = {**DEFAULTS, **o}
    grid, band = tariff(now, o, r)
    solar = max(r.solar_w, 0.0) if r.solar_w is not None else 0.0
    house = r.house_w
    cap = capacity_kwh(o, r)
    hrs = hours_until_cheap(now, o, r)
    protect = protect_soc(now, o, r)
    battery_ok = bool(o[CONF_BATTERY]) and r.soc is not None and r.soc > protect
    out_w = battery_out_w(o) if battery_ok else 0.0
    battery_ess = bool(o[CONF_BATTERY]) and r.soc is not None and r.soc > float(o[CONF_BATTERY_RESERVE])
    out_ess = battery_out_w(o) if battery_ess else 0.0

    if band == "night":
        supply = float(o[CONF_IMPORT_LIMIT_KW]) * 1000
        source = "grid_offpeak"
    else:
        supply = solar + out_w
        source = "solar_battery" if solar > 0 and battery_ok else "solar" if solar > 0 else "battery" if battery_ok else "grid_expensive"
    headroom = None if house is None else supply - house
    supply_ess = supply if band == "night" else solar + out_ess  # essential loads may use the battery down to the plain reserve
    headroom_ess = None if house is None else supply_ess - house
    if headroom is not None and headroom <= 0 and band != "night":
        source = "grid_expensive"

    # Marginal price: what the next watt would cost.
    solar_spare = solar - house if house is not None else 0.0
    batt_spare = out_w - max(r.battery_w or 0.0, 0.0)
    if band == "night":
        price = grid
    elif solar_spare > 0 and export_price(o, r) < grid:
        price = export_price(o, r)
    elif batt_spare > 0 and battery_ok and battery_price(o) < grid:
        price = battery_price(o)
    else:
        price = grid
    level = price_level(price, o)

    usable_kwh = max(0.0, (r.soc - float(o[CONF_BATTERY_RESERVE])) / 100.0 * cap) if r.soc is not None and cap > 0 else None
    draw_kw = max((house or 0.0) - solar, 0.0) / 1000.0
    runway = None if usable_kwh is None or draw_kw <= 0 else round(usable_kwh / draw_kw, 1)

    return {
        "grid_price": round(grid, 2), "effective_price": round(price, 2), "band": band, "price_level": level,
        "gas_price": round(gas_price(o, r), 2), "export_price": round(export_price(o, r), 2),
        "cheap_supply_w": round(supply), "headroom_w": None if headroom is None else round(headroom), "cheap_source": source,
        "battery_protect_soc": round(protect, 1), "battery_runway_h": runway, "hours_until_cheap": round(hrs, 1),
        "headroom_essential_w": None if headroom_ess is None else round(headroom_ess),
        "cheap_power_available": _cheap_available(band, headroom, level),
        "battery_max_unknown": bool(o[CONF_BATTERY]) and battery_out_w(o) <= 0,
    }


# What depends on the solar, house and battery readings. Without them these are not "zero" or "the grid", they are unknown.
CHEAP_KEYS = ("effective_price", "price_level", "cheap_supply_w", "headroom_w", "headroom_essential_w", "cheap_source",
              "cheap_power_available", "battery_runway_h")
HOLD_SECONDS = 300


def hold_or_blank(data: dict, last_good: dict | None, age_s: float | None, missing: list) -> dict:
    """When a sensor the cheap-power figures need has not reported: keep the last complete answer for up to HOLD_SECONDS (a flaky sensor,
    a slow start), then publish them as unknown. Returns `data` changed in place, with 'incomplete' (the missing sensor settings) and
    'stale' (True while an older answer is being held)."""
    data["incomplete"] = list(missing)
    data["stale"] = False
    if not missing:
        return data
    if last_good and age_s is not None and age_s <= HOLD_SECONDS:
        data.update(last_good)
        data["stale"] = True
    else:
        for key in CHEAP_KEYS:
            data[key] = None
    return data


def _cheap_available(band: str, headroom: float | None, level: str) -> bool | None:
    """A fact, not an instruction: is there cheap power for more load right now? None when it cannot be told."""
    if headroom is None:
        return True if band == "night" or level != "expensive" else None
    return headroom > 0 or level != "expensive"


def price_level(price: float, o: dict) -> str:
    o = {**DEFAULTS, **o}
    if price <= float(o[CONF_CHEAP_BELOW]):
        return "cheap"
    if price >= float(o[CONF_EXPENSIVE_ABOVE]):
        return "expensive"
    return "normal"
