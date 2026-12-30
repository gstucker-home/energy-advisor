"""Energy Advisor: tariff, battery and solar state published as entities other integrations can read."""
from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from . import websocket_api
from .const import DOMAIN
from .coordinator import AdvisorCoordinator

PLATFORMS = ["sensor", "binary_sensor"]
PANEL_URL = "energy-advisor"
STATIC = "/energy_advisor_static"


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    websocket_api.async_register(hass)
    await hass.http.async_register_static_paths([StaticPathConfig(STATIC, str(Path(__file__).parent / "frontend"), False)])
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    coordinator = AdvisorCoordinator(hass, entry)
    await coordinator.async_load_learned()
    await coordinator.async_config_entry_first_refresh()
    coordinator.async_listen()
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    if PANEL_URL not in hass.data.get("frontend_panels", {}):
        await panel_custom.async_register_panel(
            hass, webcomponent_name="energy-advisor-panel", frontend_url_path=PANEL_URL,
            module_url=f"{STATIC}/energy-advisor-panel.js?v=7", sidebar_title="Energy Advisor",
            sidebar_icon="mdi:flash", require_admin=False,
        )
    entry.async_on_unload(entry.add_update_listener(_reload))
    return True


async def _reload(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        hass.data[DOMAIN].pop(entry.entry_id, None)
        frontend.async_remove_panel(hass, PANEL_URL)
    return ok
