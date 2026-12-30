"""Sensors published by Energy Advisor."""
from __future__ import annotations

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import PERCENTAGE, UnitOfEnergy, UnitOfPower, UnitOfTime

from .const import DOMAIN
from .entity import AdvisorEntity

PRICE = "p/kWh"
LEVELS = ["cheap", "normal", "expensive"]
BANDS = ["night", "day", "peak"]
SOURCES = ["grid_offpeak", "solar", "battery", "solar_battery", "grid_expensive"]

# key, name, unit, device class, enum options, decimals
SENSORS = [
    ("grid_price", "grid price", PRICE, None, None, 2),
    ("effective_price", "effective price", PRICE, None, None, 2),
    ("band", "band", None, SensorDeviceClass.ENUM, BANDS, None),
    ("price_level", "price level", None, SensorDeviceClass.ENUM, LEVELS, None),
    ("gas_price", "gas price", PRICE, None, None, 2),
    ("export_price", "export price", PRICE, None, None, 2),
    ("cheap_supply_w", "cheap supply", UnitOfPower.WATT, SensorDeviceClass.POWER, None, 0),
    ("headroom_w", "headroom", UnitOfPower.WATT, SensorDeviceClass.POWER, None, 0),
    ("headroom_essential_w", "headroom essential", UnitOfPower.WATT, SensorDeviceClass.POWER, None, 0),
    ("cheap_source", "cheap source", None, SensorDeviceClass.ENUM, SOURCES, None),
    ("battery_soc", "battery soc", PERCENTAGE, SensorDeviceClass.BATTERY, None, 1),
    ("battery_protect_soc", "battery protect soc", PERCENTAGE, None, None, 1),
    ("battery_runway_h", "battery runway h", UnitOfTime.HOURS, SensorDeviceClass.DURATION, None, 1),
    ("gas_yesterday", "gas yesterday", UnitOfEnergy.KILO_WATT_HOUR, SensorDeviceClass.ENERGY, None, 2),
    ("electricity_yesterday", "electricity yesterday", UnitOfEnergy.KILO_WATT_HOUR, SensorDeviceClass.ENERGY, None, 2),
]


async def async_setup_entry(hass, entry, async_add_entities) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]
    async_add_entities(AdvisorSensor(coordinator, *spec) for spec in SENSORS)


class AdvisorSensor(AdvisorEntity, SensorEntity):
    def __init__(self, coordinator, key, name, unit, device_class, options, decimals) -> None:
        super().__init__(coordinator, key, name)
        self._attr_native_unit_of_measurement = unit
        self._attr_device_class = device_class
        if options:
            self._attr_options = options
        elif unit is not None and device_class != SensorDeviceClass.ENERGY:
            self._attr_state_class = SensorStateClass.MEASUREMENT
        if decimals is not None:
            self._attr_suggested_display_precision = decimals

    @property
    def native_value(self):
        return self._value
