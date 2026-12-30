"""Shared entity base."""
from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import AdvisorCoordinator


class AdvisorEntity(CoordinatorEntity[AdvisorCoordinator]):
    """One published value. It is unavailable when the advisor cannot work the value out, so consumers can fall back."""
    _attr_has_entity_name = True

    def __init__(self, coordinator: AdvisorCoordinator, key: str, name: str) -> None:
        super().__init__(coordinator)
        self._key = key
        self._attr_name = name.capitalize()
        self._attr_unique_id = f"{DOMAIN}_{key}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, coordinator.entry.entry_id)}, name="Energy Advisor", manufacturer="Energy Advisor")

    @property
    def _value(self):
        return (self.coordinator.data or {}).get(self._key)

    @property
    def available(self) -> bool:
        return super().available and self._value is not None
