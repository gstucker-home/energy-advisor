"""Solar and storage page helpers (pure: no Home Assistant imports)."""
from __future__ import annotations


def dashboard_counters(prefs: dict) -> dict:
    """The kWh counters the Home Assistant Energy dashboard uses: {role: [entity ids]}. Pure, so it can be tested."""
    out = {"solar": [], "import": [], "export": [], "charge": [], "discharge": []}
    for src in (prefs or {}).get("energy_sources", []):
        kind = src.get("type")
        if kind == "solar" and src.get("stat_energy_from"):
            out["solar"].append(src["stat_energy_from"])
        elif kind == "battery":
            if src.get("stat_energy_from"):
                out["discharge"].append(src["stat_energy_from"])
            if src.get("stat_energy_to"):
                out["charge"].append(src["stat_energy_to"])
        elif kind == "grid":
            for f in src.get("flow_from") or []:
                if f.get("stat_energy_from"):
                    out["import"].append(f["stat_energy_from"])
            for f in src.get("flow_to") or []:
                if f.get("stat_energy_to"):
                    out["export"].append(f["stat_energy_to"])
            if src.get("stat_energy_from") and not src.get("flow_from"):
                out["import"].append(src["stat_energy_from"])
            if src.get("stat_energy_to") and not src.get("flow_to"):
                out["export"].append(src["stat_energy_to"])
    return out
