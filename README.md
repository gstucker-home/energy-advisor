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

## Install

With [HACS](https://hacs.xyz): HACS, three-dot menu, Custom repositories, add `https://github.com/gstucker-home/energy-advisor` as an Integration, then download Energy Advisor and restart Home Assistant. Then Settings, Devices & services, Add integration, Energy Advisor. Setup looks for Octopus Energy and AlphaESS and offers to fill in the price, solar, house and battery sensors from them; for anything else you choose the sensors yourself, and everything can be changed later under Settings on the page. A sidebar entry "Energy Advisor" appears once it is set up.

Manually: copy `custom_components/energy_advisor` into your Home Assistant `custom_components` folder and restart.

## Where the figures come from

Energy Advisor only reads sensors you choose in its Settings tab. Nothing is tied to one supplier or inverter, and each sensor's own unit is used.

- **Import, export and gas rate sensors**: the price right now. Pounds, pence, cents, per kWh or per MWh are all understood.
- **Low-rate (off-peak) flag**: a binary sensor that is on while the supplier's low rate applies.
- **Rates schedule**: the entity that lists every rate slot of the day with its start, end and price. If you do not choose one, Energy Advisor looks in the same integration as your import-rate sensor for the entity whose price right now equals your import rate, so no names are guessed and any supplier works. It reads the common layouts (Octopus Energy "rates", Nordpool "raw_today" and "raw_tomorrow", Amber "forecasts", and similar lists with a start, an end and a price). With a schedule, the Tariff card shows the real rates and hours, the time until the next cheap slot is exact, and the battery's charging cost is the lowest rate in it. A supplier with no such list needs the cheap-window times typed in.
- **Solar, house consumption, grid and battery sensors**: for headroom and the protected battery charge.

With no supplier sensors chosen, the rates and hours typed in Settings (or the Edit rates button on the Tariff card) are used instead.

## Loads

The Loads tab lists individual loads that have their own power sensor (a CT clamp on the air conditioners, a smart plug, a sub-meter). Add them under Settings, Loads: a name and any sensor in W or kW. Each shows what it is drawing now, its share of the house load, and what it costs to run per hour at the current price of the next unit. Their power is part of the house load, so the tab also shows how much of the house load is not metered individually.
