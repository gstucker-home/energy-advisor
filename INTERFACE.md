# Energy Advisor interface (draft v0)

Energy Advisor is an information provider. It reads sensors and publishes numbers; it never switches,
starts or stops anything. Deciding what to do with the numbers is the consumer's job.

Consumers must treat every entity as optional and fall back to local settings when it is missing or
`unavailable`. Detect the integration with `hass.config_entries.async_entries("energy_advisor")`.
Never use `dependencies` in a consumer's manifest.

Entity ids below are the defaults; consumers should read them through the integration's registry
entries (unique ids `energy_advisor_<key>`), not hard-coded names.

| Key | Entity | Type | Unit | Meaning |
|---|---|---|---|---|
| `grid_price` | `sensor.energy_advisor_grid_price` | sensor | p/kWh | Tariff price now (peak, day or night) |
| `effective_price` | `sensor.energy_advisor_effective_price` | sensor | p/kWh | Price of the next watt: the export rate when solar is spare, the round-trip-adjusted battery cost when the battery has output to spare above its protected charge, otherwise the grid price |
| `band` | `sensor.energy_advisor_band` | enum sensor | | `night`, `day`, `peak` (the tariff band; where the power comes from is `cheap_source`) |
| `price_level` | `sensor.energy_advisor_price_level` | enum sensor | | `cheap`, `normal`, `expensive` (thresholds configurable) |
| `battery_soc` | `sensor.energy_advisor_battery_soc` | sensor | % | Battery state of charge (passthrough) |
| `gas_price` | `sensor.energy_advisor_gas_price` | sensor | p/kWh | Gas unit price |
| `gas_yesterday` | `sensor.energy_advisor_gas_yesterday` | sensor | kWh | Yesterday's gas use (passthrough of the chosen meter sensor) |
| `electricity_yesterday` | `sensor.energy_advisor_electricity_yesterday` | sensor | kWh | Yesterday's electricity use (passthrough) |
| `cheap_supply_w` | `sensor.energy_advisor_cheap_supply` | sensor | W | Cheap power available now: the grid limit during the low-rate period, otherwise solar plus the battery's output above its protected charge |
| `headroom_w` | `sensor.energy_advisor_headroom` | sensor | W | Cheap supply minus current house load, for optional loads. Zero or negative means the next watt comes from expensive grid power |
| `cheap_source` | `sensor.energy_advisor_cheap_source` | enum sensor | | `grid_offpeak`, `solar`, `battery`, `solar_battery`, `grid_expensive` |
| `battery_protect_soc` | `sensor.energy_advisor_battery_protect_soc` | sensor | % | Charge optional loads must leave in the battery |
| `battery_runway_h` | `sensor.energy_advisor_battery_runway_h` | sensor | h | How long the battery above reserve lasts at the current net draw |
| `headroom_essential_w` | `sensor.energy_advisor_headroom_essential` | sensor | W | Same, but the battery counts down to the plain reserve. For loads that matter more |
| `cheap_power_available` | `binary_sensor.energy_advisor_cheap_power_available` | binary | | There is cheap headroom, or the price is not expensive. A fact, not an instruction |

