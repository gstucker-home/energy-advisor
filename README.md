# Energy Advisor

A Home Assistant integration that reads your electricity tariff, battery and solar state, and publishes
the result as plain entities. It is an advisor, not a controller: it never switches anything. Other integrations (Climate Control, or anything you build)
read those entities to decide when electricity is cheap, expensive or free.

It depends on nothing, and nothing depends on it: consumers detect it when present and fall back to
their own settings when it is not. See [INTERFACE.md](INTERFACE.md) for the entities.

## Status (0.0.1, in development)

Done: a sidebar page (Energy Advisor) showing the live price, cheap-power headroom, battery, sensors in use and the last 24 hours; settings (live price sensors, typed tariff, battery, solar and house load, previous-day usage) with a
config and options flow, and the pricing and headroom maths (`pricing.py`, including unit conversion).
Not done: the entities themselves, the recompute coordinator that reads the chosen sensors, and importing
settings from Climate Control.

## Where the figures come from

Energy Advisor only reads sensors you choose in its Settings tab. Nothing is tied to one supplier or inverter, and each sensor's own unit is used.

- **Import, export and gas rate sensors**: the price right now. Pounds, pence, cents, per kWh or per MWh are all understood.
- **Cheap-window flag**: a binary sensor that is on while the cheap rate applies.
- **Rates schedule**: the entity that lists every rate slot of the day with its start, end and price (for Octopus Energy, the "current day rates" event; tomorrow's "next day rates" is read automatically). With it, the Tariff card shows the real rates and hours, the time until the next cheap slot is exact, and the battery's charging cost is the lowest rate in the schedule.
- **Solar, house consumption, grid and battery sensors**: for headroom and the protected battery charge.

With no supplier sensors chosen, the rates and hours typed in Settings (or the Edit rates button on the Tariff card) are used instead.
