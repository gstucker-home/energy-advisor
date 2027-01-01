"""The Supplier page: only what the energy supplier's own integration publishes (pure: no Home Assistant imports).

Nothing here comes from the inverter, the battery or any other integration. The supplier's sensors are found from the
import, export and gas rate sensors chosen in Settings. A supplier whose sensors are laid out like Octopus Energy's gets
the full page; any other supplier gets the rates and the schedule, and the page says what it could not find.
"""
from __future__ import annotations

from . import pricing
from .const import *

BAD = ("unknown", "unavailable", "none", "")

# Octopus Energy: sensors that sit beside the rate sensor, found by their documented ending.
OCTOPUS = "octopus_energy"


def _f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _base(eid, ending):
    return eid[: -len(ending)] if eid and eid.endswith(ending) else None


def _clean(st):
    """(state text, attributes) of a live entity, or None when it is missing or has no value."""
    if st is None or str(st[0]).lower() in BAD:
        return None
    return st


def _slots(attrs, parse, now, rate_p):
    """[{s, e, p}] rate slots in pence. The schedule has no unit of its own, so it is matched to the live rate sensor."""
    raw = pricing.parse_slots(attrs or {}, parse)
    if not raw:
        return []
    f = pricing.schedule_factor([v for _, _, v in raw], pricing.schedule_now(raw, now), rate_p)
    return [{"s": s.isoformat(), "e": e.isoformat(), "p": round(v * f, 3)} for s, e, v in raw]


def _pence(value, unit):
    v = _f(value)
    return None if v is None else pricing.to_pence(v, unit)


def _money_p(value):
    """Pounds to pence for a money sensor (standing charge, cost)."""
    v = _f(value)
    return None if v is None else round(v * 100, 2)


def _rate_block(get, rate_eid, parse, now):
    """Everything known about one fuel's rate: now, next, standing charge, tariff, today's and tomorrow's slots."""
    out = {"entity": rate_eid, "now_p": None}
    cur = _clean(get(rate_eid))
    if cur is None:
        return out
    a = cur[1]
    rate_p = _pence(cur[0], a.get("unit_of_measurement"))
    out.update(now_p=None if rate_p is None else round(rate_p, 3), tariff=a.get("tariff"), until=a.get("end"), capped=a.get("is_capped"),
               smart=a.get("is_smart_meter"), meter=a.get("mpan") or a.get("mprn"), serial=a.get("serial_number"),
               day_min_p=_pence(a.get("current_day_min_rate"), a.get("unit_of_measurement")),
               day_max_p=_pence(a.get("current_day_max_rate"), a.get("unit_of_measurement")),
               day_avg_p=_pence(a.get("current_day_average_rate"), a.get("unit_of_measurement")))
    base = _base(rate_eid, "_current_rate")
    if base:
        nxt = _clean(get(base + "_next_rate"))
        if nxt:
            out["next_p"] = _pence(nxt[0], nxt[1].get("unit_of_measurement"))
            out["next_from"] = nxt[1].get("start")
        sc = _clean(get(base + "_current_standing_charge"))
        if sc:
            out["standing_p"] = _money_p(sc[0])
        today = _clean(get(base.replace("sensor.", "event.", 1) + "_current_day_rates"))
        nxt_day = _clean(get(base.replace("sensor.", "event.", 1) + "_next_day_rates"))
        out["today"] = _slots(today[1], parse, now, rate_p) if today else []
        out["tomorrow"] = _slots(nxt_day[1], parse, now, rate_p) if nxt_day else []
    return out


def _previous_day(get, kwh_eid, cost_eid, parse):
    """Yesterday's (the latest day the supplier has reported) usage and bill, with every half hour."""
    kwh, cost = _clean(get(kwh_eid)) if kwh_eid else None, _clean(get(cost_eid)) if cost_eid else None
    if not kwh and not cost:
        return None
    ka, ca = (kwh[1] if kwh else {}), (cost[1] if cost else {})
    by_start = {}
    for c in ka.get("charges") or []:
        by_start[c.get("start")] = {"s": c.get("start"), "kwh": _f(c.get("consumption")) or 0.0}
    for c in ca.get("charges") or []:
        row = by_start.setdefault(c.get("start"), {"s": c.get("start"), "kwh": _f(c.get("consumption")) or 0.0})
        row["rate_p"] = None if _f(c.get("rate")) is None else round(_f(c["rate"]) * 100, 3)
    slots = [by_start[k] for k in sorted(k for k in by_start if k)]
    total = _f(cost[0]) if cost else None
    standing = _f(ca.get("standing_charge"))
    energy_cost = _f(ca.get("total_without_standing_charge"))
    if energy_cost is None and total is not None and standing is not None:
        energy_cost = round(total - standing, 2)
    used = _f(kwh[0]) if kwh else None
    if used is None and slots:
        used = round(sum(s["kwh"] for s in slots), 3)
    day = (ca.get("last_reset") or ka.get("last_reset") or "")[:10] or None
    return {"day": day, "kwh": used, "cost": total, "energy_cost": energy_cost, "standing": standing, "slots": slots,
            "tariff_code": ca.get("tariff_code"), "estimated": ka.get("is_estimated"),
            "avg_p": round(energy_cost / used * 100, 2) if energy_cost is not None and used else None,
            "kwh_entity": kwh_eid if kwh else None, "cost_entity": cost_eid if cost else None}


def _extras(get, ids):
    """Octoplus: spins and the Power Down event. `ids` is every entity of the supplier integration."""
    out = {"spins": {}, "power_down": None}
    for eid in ids:
        if "wheel_of_fortune_spins" in eid:
            st = _clean(get(eid))
            if st and _f(st[0]) is not None:
                out["spins"]["gas" if eid.endswith("_gas") else "electricity"] = int(_f(st[0]))
        elif eid.startswith("calendar.") and "octoplus_power_down" in eid:
            st = get(eid)
            out["power_down"] = {"on": bool(st and st[0] == "on"), "entity": eid}
        elif eid.startswith("event.") and eid.endswith("octoplus_power_down_events"):
            st = _clean(get(eid))
            if st:
                out["power_down_events"] = {"available": len(st[1].get("available_events") or []), "joined": len(st[1].get("joined_events") or [])}
    if not out["spins"] and out["power_down"] is None:
        return None
    return out


def build(opts, platform, ids, get, parse, now, title=None):
    """opts: the saved options. platform: the integration that owns the import rate sensor (or None).
    ids: every entity id of that integration. title: the integration's name in Home Assistant. get(eid) -> (state, attributes) or None. parse/now: date helpers."""
    imp, exp, gas = opts.get(CONF_IMPORT_RATE_SENSOR), opts.get(CONF_EXPORT_RATE_SENSOR), opts.get(CONF_GAS_RATE_SENSOR)
    out = {"supplier": title or ("Octopus Energy" if platform == OCTOPUS else platform), "platform": platform, "found": bool(imp or gas or exp), "missing": []}
    if not out["found"]:
        return out
    out["electricity"] = _rate_block(get, imp, parse, now) if imp else None
    out["export"] = _rate_block(get, exp, parse, now) if exp else None
    out["gas"] = _rate_block(get, gas, parse, now) if gas else None
    # the low-rate flag
    flag = _clean(get(opts.get(CONF_OFFPEAK_SENSOR))) if opts.get(CONF_OFFPEAK_SENSOR) else None
    if flag and out["electricity"] is not None:
        out["electricity"]["low_rate_now"] = flag[0] == "on"
        out["electricity"]["low_rate_until"] = flag[1].get("current_end") if flag[0] == "on" else None
        out["electricity"]["low_rate_next"] = flag[1].get("next_start")
    if platform == OCTOPUS:
        ib = _base(imp, "_current_rate")
        gb = _base(gas, "_current_rate")
        out["electricity_yesterday"] = _previous_day(get, ib and ib + "_previous_accumulative_consumption", ib and ib + "_previous_accumulative_cost", parse) if ib else None
        out["gas_yesterday"] = _previous_day(get, gb and gb + "_previous_accumulative_consumption_kwh", gb and gb + "_previous_accumulative_cost", parse) if gb else None
        xb = _base(exp, "_current_rate") if exp else None
        out["export_yesterday"] = _previous_day(get, xb and xb + "_previous_accumulative_consumption", xb and xb + "_previous_accumulative_cost", parse) if xb else None
        want = {"e_kwh": ib and ib + "_previous_accumulative_consumption", "e_cost": ib and ib + "_previous_accumulative_cost",
                "g_kwh": gb and gb + "_previous_accumulative_consumption_kwh", "g_cost": gb and gb + "_previous_accumulative_cost",
                "x_kwh": xb and xb + "_previous_accumulative_consumption", "x_cost": xb and xb + "_previous_accumulative_cost"}
        out["history"] = {k: v for k, v in want.items() if v and get(v) is not None}   # the sensors the History graphs read, even while they have no value yet
        out["extras"] = _extras(get, ids)
        if ib and out["electricity_yesterday"] is None:
            out["missing"].append("Yesterday's electricity (the supplier integration has no previous-day sensors)")
        if gb and out["gas_yesterday"] is None:
            out["missing"].append("Yesterday's gas")
    else:
        out["electricity_yesterday"] = out["gas_yesterday"] = out["export_yesterday"] = out["extras"] = None
        out["history"] = {}
        out["missing"].append("This supplier's integration is not one Energy Advisor knows beyond its rates, so standing charges and yesterday's bill are not shown.")
    return out
