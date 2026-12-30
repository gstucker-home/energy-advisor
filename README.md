# Energy Advisor

A Home Assistant integration that reads your electricity tariff, battery and solar state, and publishes
the result as plain entities. It is an advisor, not a controller: it never switches anything. Other integrations (Climate Control, dehumidifier automations, anything)
read those entities to decide when electricity is cheap, expensive or free.

It depends on nothing, and nothing depends on it: consumers detect it when present and fall back to
their own settings when it is not. See [INTERFACE.md](INTERFACE.md) for the entities.

## Status (0.0.1, in development)

Done: a sidebar page (Energy Advisor) showing the live price, cheap-power headroom, battery, sensors in use and the last 24 hours; settings (live price sensors, typed tariff, battery, solar and house load, previous-day usage) with a
config and options flow, and the pricing and headroom maths (`pricing.py`, including unit conversion).
Not done: the entities themselves, the recompute coordinator that reads the chosen sensors, and importing
settings from Climate Control.
