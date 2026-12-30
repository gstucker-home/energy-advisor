# Energy Advisor

**Know what your next unit of electricity really costs, and how much spare solar and battery power you have.**

Energy Advisor is a Home Assistant integration that reads your tariff, solar, house load and battery, and
publishes the answers as ordinary sensors. It works with any supplier and any inverter, and it **never
switches anything**: it only advises. Other integrations and automations (Climate Control, your own
automations, dashboards) read its sensors to decide when to run things.

## What you get

- **Price of the next unit**, in pence per kWh: the export rate while solar is spare, the battery's cost
  while the battery has spare charge, otherwise the grid price. With a "cheap / normal / expensive" level.
- **Cheap power available**: how many watts you can add right now before you would draw from the grid at
  the full price, with a separate figure for essential loads that may use the battery down to its reserve.
- **Battery**: charge, the protected level that keeps enough for the hours until low-rate power returns,
  and the runway at the current draw.
- **Tariff**: your rates and their hours, read live from your supplier's integration (Octopus Energy,
  Nordpool, Amber and any integration that lists rate slots), or typed in if you have none.
- **Loads**: add the power sensors of individual devices (CT clamps, smart plugs) to see where the house
  load goes and what each costs per hour at the current price.
- A **sidebar page** with Info, Loads and Settings tabs, and sensors named `sensor.energy_advisor_*`.

## Setup in a minute

Setup looks at what is already in your Home Assistant. Octopus Energy and AlphaESS are recognised
directly, and for anything else it reads your Energy dashboard and each sensor's type to offer a short
list for every field, with the best match already chosen. You see what it found before anything is saved,
and can change any of it later under Settings.

It depends on nothing, and nothing depends on it: consumers use it when present and fall back to their own
settings when it is not. See [INTERFACE.md](INTERFACE.md) for the entities.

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
