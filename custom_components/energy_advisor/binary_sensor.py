"""Binary sensors published by Energy Advisor."""
from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorEntity

from .const import DOMAIN
from .entity import AdvisorEntity


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    async_add_entities([CheapPowerAvailable(hass.data[DOMAIN][entry.entry_id])])


class CheapPowerAvailable(AdvisorEntity, BinarySensorEntity):
    """On when there is cheap headroom, or the price is not expensive. A fact, not an instruction."""

    def __init__(self, coordinator) -> None:
        super().__init__(coordinator, "cheap_power_available", "cheap power available")

    @property
    def is_on(self):
        return self._value
