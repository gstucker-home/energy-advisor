/* Energy Advisor page. Info tab: what it knows right now, and why. Settings tab: the sensors and values it works from. */
const REFRESH_MS = 10000;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const pence = (v) => (num(v) === null ? "n/a" : num(v).toFixed(2) + "p");
const watts = (v) => (num(v) === null ? "n/a" : Math.round(num(v)).toLocaleString() + " W");
const pct = (v) => (num(v) === null ? "n/a" : num(v).toFixed(1) + "%");
const hours = (v) => (num(v) === null ? "n/a" : num(v) >= 48 ? "more than 2 days" : num(v).toFixed(1) + " h");
const hhmm = (v) => String(v || "").slice(0, 5);
const mins = (v) => { const p = String(v || "0:0").split(":"); return Number(p[0]) * 60 + Number(p[1] || 0); };
const BAND = { night: "low-rate period, night rate", day: "day rate", peak: "peak rate" };
const SOURCE = {
  grid_offpeak: ["Low-rate grid power", "It is the low-rate period, so the grid itself is the cheap supply."],
  solar: ["Solar", "Solar generation is covering the house and has some to spare."],
  battery: ["Battery", "The battery can carry more load above its protected charge."],
  solar_battery: ["Solar and battery", "Solar plus the battery's output above its protected charge."],
  grid_expensive: ["Expensive grid power", "No cheap supply is spare: the next watt comes from the grid at the full rate."],
};
const LEVEL = { cheap: ["Cheap", "#2e7d32"], normal: ["Normal", "#b26a00"], expensive: ["Expensive", "#c62828"] };
const BAND_COLOUR = { night: "#2e7d32", day: "#ef6c00", peak: "#c62828" };   // green cheap, orange standard, red peak

/* Rates and the hours they apply to: used by the Tariff pop-out and by the Settings tab. */
const RATE_FIELDS = [
  { k: "rate_day", t: "num", lo: 0, hi: 200, st: 0.01, u: "p/kWh", l: "Day rate", tip: "Every hour that is not in the night or peak window." },
  { k: "rate_night", t: "num", lo: 0, hi: 200, st: 0.01, u: "p/kWh", l: "Night rate", tip: "The cheap rate. It is also what charging the battery is assumed to cost." },
  { k: "night_start", t: "time", l: "Night rate starts" },
  { k: "night_end", t: "time", l: "Night rate ends" },
  { k: "rate_peak", t: "num", lo: 0, hi: 200, st: 0.01, u: "p/kWh", l: "Peak rate (0 = none)", tip: "Only if your tariff has a dearer peak. It overrides the day and night rates during its window." },
  { k: "peak_start", t: "time", l: "Peak rate starts" },
  { k: "peak_end", t: "time", l: "Peak rate ends" },
  { k: "rate_export", t: "num", lo: 0, hi: 200, st: 0.01, u: "p/kWh", l: "Export rate", tip: "What a unit of exported solar earns. It is what a solar unit is really worth." },
  { k: "gas_price", t: "num", lo: 0, hi: 200, st: 0.01, u: "p/kWh", l: "Gas price" },
];
const SECTIONS = [
  { id: "sources", title: "Live price sensors", note: "Optional. Choose sensors from your energy supplier's integration. Units (pounds, pence, per kWh or MWh) are read from each sensor. Anything left empty uses the typed tariff below.", fields: [
    { k: "import_rate_sensor", t: "ent", dom: ["sensor"], l: "Import rate", tip: "The price you pay per unit right now." },
    { k: "offpeak_sensor", t: "ent", dom: ["binary_sensor"], l: "Low-rate (off-peak) flag", tip: "On while the cheap rate applies. If not chosen, the night hours below are used." },
    { k: "export_rate_sensor", t: "ent", dom: ["sensor"], l: "Export rate" },
    { k: "gas_rate_sensor", t: "ent", dom: ["sensor"], l: "Gas rate" },
    { k: "rates_sensor", t: "ent", dom: ["event", "sensor"], l: "Rates schedule", tip: "Leave on automatic and Energy Advisor looks for it in your supplier's integration. Or choose the entity that lists today's rate slots with start, end and price (for Octopus Energy, the 'current day rates' event). It gives the real rates and cheap hours." },
  ] },
  { id: "tariff", title: "Typed tariff", hideIfSupplier: true, note: "Used whenever there is no rates schedule, because none was found or chosen above. With a schedule these are replaced by its real rates and hours. The night rate is also the cost of charging the battery.", fields: RATE_FIELDS },
  { id: "levels", title: "Price levels", note: "Where Cheap and Expensive begin, whatever the source of the price.", fields: [
    { k: "cheap_below", t: "num", lo: 0, hi: 200, st: 0.5, u: "p/kWh", l: "Cheap at or below", tip: "At or under this price the level is Cheap." },
    { k: "expensive_above", t: "num", lo: 0, hi: 200, st: 0.5, u: "p/kWh", l: "Expensive at or above", tip: "At or over this price the level is Expensive." },
  ] },
  { id: "battery", title: "Battery", note: "Optional. Optional loads may only use the battery above the reserve plus the charge needed to run the house on typical load until the low-rate period returns.", fields: [
    { k: "battery_enabled", t: "bool", l: "I have a home battery" },
    { k: "battery_soc", t: "ent", dom: ["sensor"], l: "Charge sensor (%)" },
    { k: "battery_power_sensor", t: "ent", dom: ["sensor"], l: "Power sensor", tip: "Live battery power. Positive means discharging." },
    { k: "battery_power_inverted", t: "bool", l: "Power sensor is positive while charging", tip: "Tick this if your sensor uses the opposite sign." },
    { k: "battery_capacity_sensor", t: "ent", dom: ["sensor"], l: "Capacity sensor (kWh)" },
    { k: "battery_kwh", t: "num", lo: 0, hi: 100, st: 0.1, u: "kWh", l: "Capacity if there is no sensor" },
    { k: "battery_max_sensor", t: "ent", dom: ["sensor"], l: "Maximum output sensor", tip: "A sensor with the inverter or battery maximum output, such as the inverter nominal power. Used instead of the number below when it reports." },
    { k: "battery_max_kw", t: "num", lo: 0, hi: 50, st: 0.1, u: "kW", l: "Maximum output if there is no sensor (0 = unknown)" },
    { k: "battery_roundtrip", t: "num", lo: 50, hi: 100, st: 1, u: "%", l: "Round-trip efficiency" },
    { k: "battery_reserve", t: "num", lo: 0, hi: 100, st: 1, u: "%", l: "Reserve", tip: "Never counted as available." },
    { k: "typical_load_w", t: "num", lo: 50, hi: 10000, st: 10, u: "W", l: "Typical house load", tip: "Average draw, used to keep enough charge for the hours before cheap power returns." },
  ] },
  { id: "solar", title: "Solar, house load and grid", note: "Needed to work out headroom. House consumption must not include power going into the battery. Any sensor in W or kW works.", fields: [
    { k: "solar_power_sensor", t: "ent", dom: ["sensor"], l: "Solar generation" },
    { k: "house_power_sensor", t: "ent", dom: ["sensor"], l: "House consumption" },
    { k: "grid_power_sensor", t: "ent", dom: ["sensor"], l: "Grid power", tip: "Only a cross-check." },
    { k: "import_limit_kw", t: "num", lo: 1, hi: 100, st: 0.5, u: "kW", l: "Supply limit", tip: "The headroom shown during the low-rate period." },
  ] },
  { id: "usage", title: "Previous-day usage", note: "Optional. Yesterday's totals in kWh, passed on to other integrations.", fields: [
    { k: "gas_meter_sensor", t: "ent", dom: ["sensor"], l: "Gas used yesterday" },
    { k: "electricity_meter_sensor", t: "ent", dom: ["sensor"], l: "Electricity used yesterday" },
  ] },
];

/* Which kind of entity each sensor field can use, so a dropdown offers a handful of sensors and not every entity in Home Assistant. */
const FILTER = { import_rate_sensor: "price", export_rate_sensor: "price", gas_rate_sensor: "price", offpeak_sensor: "flag", rates_sensor: "schedule",
  battery_soc: "percent", battery_power_sensor: "power", battery_capacity_sensor: "energy", battery_max_sensor: "power", solar_power_sensor: "power", house_power_sensor: "power",
  grid_power_sensor: "power", gas_meter_sensor: "energy", electricity_meter_sensor: "energy", load_entity: "power" };
const OWN = /^(sensor|binary_sensor)\.(energy_advisor|climate_control)_/;
const hasSlots = (a) => Object.values(a || {}).some((v) => Array.isArray(v) && v.some((x) => x && typeof x === "object" && ["start", "start_time", "from", "starts_at", "startsAt"].some((k) => k in x) && ["end", "end_time", "till", "to", "ends_at", "endsAt"].some((k) => k in x)));
const KIND = {
  price: (id, s) => id.startsWith("sensor.") && /\/\s*(k|M)?Wh$/i.test(s.attributes.unit_of_measurement || ""),
  power: (id, s) => id.startsWith("sensor.") && (/^(k|M)?W$/.test(s.attributes.unit_of_measurement || "") || s.attributes.device_class === "power"),
  energy: (id, s) => id.startsWith("sensor.") && (/^(k|M)?Wh$/.test(s.attributes.unit_of_measurement || "") || s.attributes.device_class === "energy"),
  percent: (id, s) => id.startsWith("sensor.") && s.attributes.unit_of_measurement === "%",
  flag: (id) => id.startsWith("binary_sensor."),
  schedule: (id, s) => /^(event|sensor)\./.test(id) && hasSlots(s.attributes),
};

class EnergyAdvisorPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._status = null; this._lastStatus = 0; this._busy = false; this._error = null;
    this._tab = "info"; this._modal = false; this._msg = null; this._rendered = false;
    this.shadowRoot.addEventListener("click", (e) => this._click(e));
    this.shadowRoot.addEventListener("change", (e) => { if (e.target.dataset && (e.target.dataset.k === "import_rate_sensor" || e.target.dataset.k === "rates_sensor")) this._applySupplier(); });
  }
  set hass(h) { this._hass = h; this._tick(); }
  set narrow(_v) {}
  set panel(_v) {}
  set route(_v) {}

  /* ---------- data ---------- */
  async _tick() {
    const now = Date.now();
    if (this._busy || !this._hass) return;
    if (this._status && now - this._lastStatus < REFRESH_MS) return;
    await this._load(now);
  }

  async _load(now = Date.now()) {
    this._busy = true; this._lastStatus = now;
    try { this._status = await this._hass.callWS({ type: "energy_advisor/status" }); this._error = null; }
    catch (e) { this._error = (e && e.message) || "Energy Advisor is not set up."; }
    this._busy = false;
    this._render();
  }

  /* ---------- actions ---------- */
  _click(e) {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    if (act === "close" && el.classList.contains("overlay") && e.target !== el) return; // a click inside the pop-out must not close it
    if (act === "tab") { e.preventDefault(); this._tab = el.dataset.tab; this._msg = null; this._render(true); }
    else if (act === "rates") { this._modal = true; this._msg = null; this._render(true); }
    else if (act === "close") { this._modal = false; this._msg = null; this._render(true); }
    else if (act === "save") this._save(el.dataset.sec);
    else if (act === "addload") { const l = this.shadowRoot.querySelector(".loadlist"); if (l) { l.insertAdjacentHTML("beforeend", this._loadRow({})); this._fillSelects(); } }
    else if (act === "rmload") { const r = el.closest(".loadrow"); if (r) r.remove(); }
    else if (act === "showall") { this._showAll = el.checked; this._fillSelects(); }
    else if (act === "use") { const s = this.shadowRoot.querySelector(`[data-k="${el.dataset.k}"]`); if (s) { s.value = el.dataset.v; s.dispatchEvent(new Event("change", { bubbles: true })); s.scrollIntoView({ block: "center" }); } }
  }

  async _save(sec) {
    const box = this.shadowRoot.querySelector(`[data-sec="${sec}"]`);
    if (!box) return;
    const options = {};
    if (sec === "loads") {
      const loads = [];
      for (const row of box.querySelectorAll(".loadrow")) {
        const name = row.querySelector("[data-load=name]").value.trim(), entity = row.querySelector("select").value;
        if (!name && !entity) continue;
        if (!name || !entity) { this._msg = { sec, ok: false, text: "Each load needs a name and a power sensor." }; this._render(true); return; }
        loads.push({ name, entity });
      }
      options.loads = loads;
    }
    if (sec !== "loads") for (const inp of box.querySelectorAll("[data-k]")) {
      const k = inp.dataset.k;
      if (inp.type === "checkbox") options[k] = inp.checked;
      else if (inp.type === "number") { if (inp.value === "") { this._msg = { sec, ok: false, text: "Fill in every number." }; this._render(true); return; } options[k] = Number(inp.value); }
      else options[k] = inp.value;
    }
    try {
      await this._hass.callWS({ type: "energy_advisor/set_options", options });
      this._msg = { sec, ok: true, text: "Saved. Energy Advisor is reloading, this takes a few seconds." }; this._modal = false;
      this._render(true);
      await new Promise((r) => setTimeout(r, 5000));
      await this._load();
      this._msg = { sec, ok: true, text: "Saved." }; this._render(true);
    } catch (e) { this._msg = { sec, ok: false, text: (e && e.message) || "Could not save." }; this._render(true); }
  }

  /* Fill each sensor dropdown with the entities that fit its field. Keeps the current choice, and shows everything when the switch is on. */
  _fillSelects() {
    const root = this.shadowRoot, st = this._hass.states, all = !!this._showAll, ents = this._hass.entities || {};
    const imp = (root.querySelector('[data-k="import_rate_sensor"]') || {}).value || "";
    for (const sel of root.querySelectorAll("select[data-k]")) {
      const k = sel.dataset.k, kind = FILTER[k], cur = sel.dataset.filled ? sel.value : sel.dataset.cur;
      let ids = Object.keys(st).filter((id) => !OWN.test(id));
      const fits = (id) => (KIND[kind] ? KIND[kind](id, st[id]) : true);
      let list = all || !kind ? ids : ids.filter(fits);
      if (kind === "flag" && !all && imp && ents[imp]) {     // the low-rate flag belongs to the same integration as the import rate
        const same = list.filter((id) => ents[id] && ents[id].platform === ents[imp].platform);
        if (same.length) list = same;
      }
      if (kind === "percent" && !all) { const b = list.filter((id) => st[id].attributes.device_class === "battery" || /soc|batter|charge/i.test(id)); if (b.length) list = b; }
      const rows = list.map((id) => [id, st[id].attributes.friendly_name || id]).sort((a, b) => a[1].localeCompare(b[1]));
      if (cur && !rows.some((r) => r[0] === cur)) rows.unshift([cur, (st[cur] && st[cur].attributes.friendly_name) || cur]);
      const none = k === "rates_sensor" && this._autoSched() ? "(found automatically)" : "(none)";
      sel.innerHTML = `<option value="">${none}</option>` + rows.map((r) => `<option value="${esc(r[0])}">${esc(r[1])}</option>`).join("");
      sel.value = cur || ""; sel.dataset.filled = "1";
    }
  }

  _autoSched() { return !!((this._status && this._status.sources) || []).some((r) => r.key === "rates_sensor" && r.set && r.auto); }

  /* ---------- form pieces ---------- */
  _control(f, cur) {
    if (f.t === "bool") return `<input type="checkbox" data-k="${f.k}" ${cur ? "checked" : ""}>`;
    if (f.t === "time") return `<input type="time" data-k="${f.k}" value="${esc(hhmm(cur))}">`;
    if (f.t === "num") return `<input type="number" data-k="${f.k}" min="${f.lo}" max="${f.hi}" step="${f.st}" value="${esc(cur ?? "")}" style="width:96px"> <span class="sub" style="display:inline">${esc(f.u || "")}</span>`;
    return `<select data-k="${f.k}" data-cur="${esc(cur || "")}"></select>`;
  }

  _fields(fields, o) {
    return fields.map((f) => `<div class="frow"><label>${esc(f.l)}${f.tip ? `<div class="sub">${esc(f.tip)}</div>` : ""}</label><span>${this._control(f, o[f.k])}</span></div>`).join("");
  }

  _section(sec, o) {
    const m = this._msg && this._msg.sec === sec.id ? `<span class="msg ${this._msg.ok ? "ok" : "bad"}">${esc(this._msg.text)}</span>` : "";
    const sug = sec.id === "sources" ? this._suggest(o) : "";
    return `<div class="card" data-sec="${sec.id}"${sec.hideIfSupplier ? " data-hide-if-supplier" : ""}><h2>${esc(sec.title)}</h2><div class="sub">${esc(sec.note)}</div>${sug}${this._fields(sec.fields, o)}
      <div class="actions"><button class="bt on" data-act="save" data-sec="${sec.id}">Save</button>${m}</div></div>`;
  }

  /* Price sensors already in Home Assistant (a supplier integration added later), offered as one-click choices. */
  _suggest(o) {
    const unit = /\/(k|M)Wh$/i, st = this._hass.states, skip = /gas|export|energy_advisor|climate_control/;
    const imports = o.import_rate_sensor ? [] : Object.keys(st).filter((id) => id.startsWith("sensor.") && unit.test(st[id].attributes.unit_of_measurement || "") && num(st[id].state) !== null && !skip.test(id)).slice(0, 5)
      .map((id) => [id, st[id].attributes.friendly_name || id, "import_rate_sensor", "Import rate"]);
    const sched = o.rates_sensor || this._autoSched() ? [] : Object.keys(st).filter((id) => /^(event|sensor)\./.test(id) && /current_day_rates$/.test(id) && Array.isArray(st[id].attributes.rates) && !skip.test(id)).slice(0, 3)
      .map((id) => [id, st[id].attributes.friendly_name || id, "rates_sensor", "Rates schedule"]);
    const c = imports.concat(sched);
    if (!c.length) return o.import_rate_sensor && o.rates_sensor ? "" : `<div class="sub" style="margin:6px 0"><b>No supplier price sensors found.</b> If you add a supplier integration to Home Assistant later, come back here and choose its sensors.</div>`;
    return `<div class="sugg"><b>Found in Home Assistant</b><div class="sub">These look like your supplier's price sensors. Pick them, then Save.</div>${c.map((x) => `<div class="frow"><label>${esc(x[1])}<div class="sub">${esc(x[3])}: ${esc(x[0])}</div></label><button class="bt" data-act="use" data-k="${x[2]}" data-v="${esc(x[0])}">Use</button></div>`).join("")}</div>`;
  }

  /* ---------- Info tab ---------- */
  _cheapHours(d, t) {
    const periods = (d.raw || {}).periods || [], low = num(t.cheap_below);
    if (periods.length && low !== null) {                    // from the supplier's own schedule
      const hm = (m) => String(Math.floor((m % 1440) / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
      const sp = periods.filter((x) => x[2] <= low).map((x) => [x[0], x[1]]);
      if (sp.length > 1 && sp[0][0] === 0 && sp[sp.length - 1][1] === 1440) { const f = sp.shift(); sp[sp.length - 1][1] = 1440 + f[1]; }
      if (sp.length) return sp.map((x) => hm(x[0]) + " to " + hm(x[1])).join(", ");
    }
    return hhmm(t.night_start) + " to " + hhmm(t.night_end);
  }

  _hero(d, t) {
    const lvl = LEVEL[d.price_level] || ["Unknown", "#757575"], src = SOURCE[d.cheap_source] || [d.cheap_source || "Unknown", ""];
    const avail = d.cheap_power_available, now = d.hours_until_cheap === 0, eff = num(d.effective_price);
    const rt = num(t.battery_roundtrip) || 90;
    const bySolar = eff !== null && num(d.export_price) !== null && Math.abs(eff - num(d.export_price)) < 0.01 && ["solar", "solar_battery"].includes(d.cheap_source);
    const why = bySolar ? `Solar is covering the house with some to spare, so the price is what that solar would earn exported (${pence(d.export_price)}).`
      : ["battery", "solar_battery"].includes(d.cheap_source) ? `Battery power costs the cheap night rate divided by the ${Math.round(rt)}% round-trip efficiency.`
      : d.cheap_source === "grid_offpeak" ? "It is the low-rate period, so this is the grid's low rate." : "No cheap power is spare, so this is the grid's own price.";
    const headroom = d.cheap_source === "grid_offpeak" || num(d.headroom_w) === null ? "" : ", " + esc(watts(d.headroom_w));
    const label = (k) => { const r = ((this._status && this._status.sources) || []).find((x) => x.key === k); return r ? r.label : k; };
    const noMax = d.battery_max_unknown ? `<div class="sub" style="color:#b26a00;margin:0 0 6px"><b>Set the battery's maximum output.</b> It is not known, so the battery counts as zero cheap supply and the headroom is understated. Add it under Settings, Battery (the inverter's rating in kW, or a sensor that reports it).</div>` : "";
    const waiting = noMax + ((d.incomplete || []).length
      ? `<div class="sub" style="color:${d.stale ? "#b26a00" : "#c62828"};margin:0 0 6px"><b>${d.stale ? "A sensor has stopped reporting. Showing the last known figures." : "Waiting for sensors."}</b> ${esc((d.incomplete || []).map(label).join(", "))} ${d.stale ? "is not reporting." : "has not reported yet, so cheap power is unknown. Other integrations get no cheap-power figures, and Climate Control uses the grid price meanwhile."}</div>` : "");
    return `<div class="card hero">${waiting}<div class="big"><span class="price">${esc(eff === null ? "n/a" : eff.toFixed(2))}</span><span class="unit">p/kWh</span>
        <span class="chip" style="background:${lvl[1]}">${esc(lvl[0])}</span></div>
      <div class="sub">What the next unit of electricity costs to use right now. This is the price other integrations are given. The grid itself charges ${esc(pence(d.grid_price))} (${esc(BAND[d.band] || d.band || "unknown")}).</div>
      <div class="row"><span>Where it comes from<div class="sub">${esc(src[1])} ${esc(why)}</div></span><b>${esc(src[0])}</b></div>
      <div class="row"><span>Cheap power available<div class="sub">${d.cheap_source === "grid_offpeak" ? "Anything up to the supply limit runs on cheap power" : "Headroom for optional loads: a device drawing less than this runs on cheap power"}</div></span><b>${avail === true ? "Yes" : avail === false ? "No" : "Unknown"}${headroom}</b></div>
      <div class="row"><span>Low-rate period starts in<div class="sub">${now ? "It is on now" : "Low rate " + esc(this._cheapHours(d, t))}</div></span><b>${now ? "now" : esc(hours(d.hours_until_cheap))}</b></div></div>`;
  }

  _supply(d, raw, t) {
    const supply = num(d.cheap_supply_w), load = num(raw.house_w), head = num(d.headroom_w), solar = num(raw.solar_w);
    const night = d.cheap_source === "grid_offpeak";
    const scale = Math.max(night ? (load || 0) * 1.5 : supply || 0, load || 0, 1) * 1.08;
    const bar = (v, color) => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, ((v || 0) / scale) * 100))}%;background:${color}"></i></div>`;
    return `<div class="card"><h2>Cheap power and the house</h2>
      <div class="sub">Cheap supply is solar plus the battery's output above its protected charge (or the whole grid in the low-rate period). Headroom is what is left after the house load.</div>
      ${night ? "" : `<div class="row"><span>Cheap supply</span><b>${esc(watts(supply))}</b></div>${bar(supply, "#2e7d32")}`}
      <div class="row"><span>House load<div class="sub">Not including power going into the battery</div></span><b>${esc(watts(load))}</b></div>${bar(load, "#1565c0")}
      <div class="row"><span>Solar generation</span><b>${esc(watts(solar))}</b></div>
      <div class="row"><span><b>Headroom for optional loads</b><div class="sub">A device fits when its draw is below this</div></span><b>${night ? "grid limit " + esc(String(t.import_limit_kw)) + " kW" : esc(watts(head))}</b></div>
      <div class="row"><span>Headroom for essential loads<div class="sub">The battery counts down to its reserve instead of the protected level</div></span><b>${night ? "-" : esc(watts(d.headroom_essential_w))}</b></div></div>`;
  }

  _battery(d, raw, t) {
    if (!t.battery_enabled) return `<div class="card"><h2>Battery</h2><div class="sub">No battery is set up.</div></div>`;
    const soc = num(raw.soc), reserve = num(t.battery_reserve), protect = num(d.battery_protect_soc), cap = num(raw.capacity_kwh);
    const usable = soc !== null && cap ? Math.max(0, ((soc - reserve) / 100) * cap) : null;
    const bw = num(raw.battery_w), state = bw === null ? "unknown" : Math.abs(bw) < 20 ? "idle" : bw > 0 ? "discharging " + watts(bw) : "charging " + watts(-bw);
    return `<div class="card"><h2>Battery</h2>
      <div class="row"><span>Charge</span><b>${esc(pct(soc))}</b></div>
      <div class="meter"><i style="width:${soc || 0}%"></i><u style="left:${reserve || 0}%" title="Reserve"></u><s style="left:${protect || 0}%" title="Protected level"></s></div>
      <div class="legend"><span><u></u> Reserve ${esc(pct(reserve))}</span><span><s></s> Protected level ${esc(pct(protect))}</span></div>
      <div class="sub">Optional loads may only use the battery above the protected level. It is the reserve plus enough to run the house on typical load (${esc(String(t.typical_load_w))} W) until the low-rate period returns. Essential loads may use it down to the reserve.</div>
      <div class="row"><span>Now</span><b>${esc(state)}</b></div>
      <div class="row"><span>Usable above the reserve</span><b>${usable === null ? "n/a" : usable.toFixed(1) + " kWh"}${cap ? " of " + cap.toFixed(1) + " kWh" : ""}</b></div>
      <div class="row"><span>Runway at the current draw<div class="sub">Charge above the reserve, shared out over the net house draw</div></span><b>${d.battery_runway_h === null || d.battery_runway_h === undefined ? "no draw on the battery" : esc(hours(d.battery_runway_h))}</b></div></div>`;
  }

  _nowMinutes() {
    const tz = this._hass && this._hass.config && this._hass.config.time_zone;
    try { return mins(new Date().toLocaleTimeString("en-GB", { timeZone: tz || undefined, hour: "2-digit", minute: "2-digit", hour12: false })); }
    catch (_e) { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); }
  }

  _strip(t) {
    const inWin = (m, a, b) => { a = mins(a); b = mins(b); return a === b ? false : a < b ? m >= a && m < b : m >= a || m < b; };
    const peak = num(t.rate_peak) > 0, segs = [];
    for (let m = 0; m < 1440; m++) {
      const band = peak && inWin(m, t.peak_start, t.peak_end) ? "peak" : inWin(m, t.night_start, t.night_end) ? "night" : "day";
      if (segs.length && segs[segs.length - 1].band === band) segs[segs.length - 1].len++; else segs.push({ band, len: 1 });
    }
    const now = this._nowMinutes();
    return `<div class="strip">${segs.map((s) => `<i style="width:${(s.len / 1440) * 100}%;background:${BAND_COLOUR[s.band]}" title="${esc(BAND[s.band])}"></i>`).join("")}<b style="left:${(now / 1440) * 100}%" title="Now"></b></div>
      <div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      <div class="legend"><span><u style="background:${BAND_COLOUR.night}"></u> Low rate</span><span><u style="background:${BAND_COLOUR.day}"></u> Standard</span><span><u style="background:${BAND_COLOUR.peak}"></u> Peak</span><span>| Now</span></div>`;
  }

  _tariff(d, s, t) {
    const src = (k) => (s.sources || []).find((r) => r.key === k && r.set), ok = (k) => { const r = src(k); return !!(r && r.ok); };
    const live = src("import_rate_sensor"), raw = d.raw || {}, periods = raw.periods || [], sched = !!src("rates_sensor") && periods.length > 0;
    const tag = (liveOk) => (liveOk ? `<span class="tag live">live</span>` : "");
    const nightP = sched ? num(raw.rate_min) : num(t.rate_night);
    const bat = t.battery_enabled ? nightP / (num(t.battery_roundtrip ?? 90) / 100) : null;
    const peak = num(t.rate_peak) > 0;
    const head = sched
      ? `<div class="sub">Every rate and its hours come from your supplier's rates schedule, so there is nothing to type.</div>`
      : live
        ? `<div class="sub">The current, export and gas rates come from your supplier's sensors. No list of today's rates and hours was found in its integration, so the day, night and peak rates and hours below are the ones you typed. <a href="#" data-act="tab" data-tab="settings" class="lnk">Choose a schedule in Settings</a> if it has one.</div>`
        : `<div class="sub">No supplier sensor is chosen, so these are the rates and hours you typed. Added an energy supplier integration since? <a href="#" data-act="tab" data-tab="settings" class="lnk">Choose its sensors in Settings</a> and the live rates replace these.</div>`;
    let strip = "", rateRows = "";
    if (sched) {
      const prices = [...new Set(periods.map((x) => Number(x[2].toFixed(2))))].sort((a, b) => a - b);   // colour by the rate's role, not by price level
      const col = (p) => { p = Number(p.toFixed(2)); return prices.length === 1 ? BAND_COLOUR.day : p === prices[0] ? BAND_COLOUR.night : prices.length >= 3 && p === prices[prices.length - 1] ? BAND_COLOUR.peak : BAND_COLOUR.day; };
      const hm = (m) => String(Math.floor((m % 1440) / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
      strip = `<div class="strip">${periods.map((x) => `<i style="width:${((x[1] - x[0]) / 1440) * 100}%;background:${col(x[2])}" title="${esc(pence(x[2]))}"></i>`).join("")}<b style="left:${(this._nowMinutes() / 1440) * 100}%" title="Now"></b></div>
        <div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
        <div class="legend"><span><u style="background:${BAND_COLOUR.night}"></u> Low rate</span><span><u style="background:${BAND_COLOUR.day}"></u> Standard</span><span><u style="background:${BAND_COLOUR.peak}"></u> Peak</span><span>| Now</span></div>`;
      const groups = {};
      const spans = {};
      periods.forEach((x) => { const k = x[2].toFixed(2); (spans[k] = spans[k] || []).push([x[0], x[1]]); });
      for (const k of Object.keys(spans)) {   // a period running past midnight is one span: 07:30 to 00:30
        const sp = spans[k];
        if (sp.length > 1 && sp[0][0] === 0 && sp[sp.length - 1][1] === 1440) { const first = sp.shift(); sp[sp.length - 1][1] = 1440 + first[1]; }
        groups[k] = sp.map((x) => hm(x[0]) + " to " + hm(x[1]));
      }
      const keys = Object.keys(groups).sort((a, b) => a - b);
      rateRows = keys.map((k, i) => `<div class="row"><span>${keys.length === 1 ? "Flat rate" : i === 0 ? "Lowest rate" : i === keys.length - 1 ? "Highest rate" : "Rate"}<div class="sub">${esc(groups[k].join(", "))}</div></span><b>${esc(pence(k))} ${tag(true)}</b></div>`).join("");
    } else {
      strip = this._strip(t);
      rateRows = `<div class="row"><span>Day rate<div class="sub">Every hour outside the windows below</div></span><b>${esc(pence(t.rate_day))}</b></div>
        <div class="row"><span>Night rate<div class="sub">${esc(hhmm(t.night_start))} to ${esc(hhmm(t.night_end))}</div></span><b>${esc(pence(t.rate_night))}</b></div>
        <div class="row"><span>Peak rate<div class="sub">${peak ? esc(hhmm(t.peak_start)) + " to " + esc(hhmm(t.peak_end)) : "This tariff has no peak rate"}</div></span><b>${peak ? esc(pence(t.rate_peak)) : "none"}</b></div>`;
    }
    return `<div class="card"><div class="hdr"><h2>Tariff</h2>${sched ? "" : `<button class="bt on" data-act="rates">Edit rates</button>`}</div>${head}
      ${strip}
      <div class="cols"><div class="row"><span>Right now<div class="sub">${esc(BAND[d.band] || d.band || "")}</div></span><b>${esc(pence(d.grid_price))} ${tag(!!(live && live.ok))}</b></div>
      ${rateRows}
      <div class="row"><span>Export rate<div class="sub">What a unit of solar is worth</div></span><b>${esc(pence(d.export_price))} ${tag(ok("export_rate_sensor"))}</b></div>
      <div class="row"><span>Gas</span><b>${esc(pence(d.gas_price))} ${tag(ok("gas_rate_sensor"))}</b></div>
      <div class="row"><span>Battery, per unit<div class="sub">Charged at the ${sched ? "lowest" : "typed night"} rate, less the round-trip loss</div></span><b>${bat === null ? "n/a" : esc(pence(bat))}</b></div></div>
      <div class="sub" style="margin-top:6px">The level is Cheap at or below ${esc(pence(t.cheap_below))} and Expensive at or above ${esc(pence(t.expensive_above))}.${src("offpeak_sensor") ? " The supplier's low-rate flag decides when the low-rate period is on." : ""}</div></div>`;
  }

  _sources(rows) {
    const live = (rows || []).filter((r) => r.set), missing = (rows || []).filter((r) => !r.set);
    const badge = (r) => `<span class="badge ${r.ok ? "ok" : "bad"}">${r.ok ? "OK" : "not available"}</span>`;
    return `<div class="card"><div class="hdr"><h2>Sensors in use</h2><button class="bt" data-act="tab" data-tab="settings">Change</button></div>
      <div class="sub">Energy Advisor only reads these. Units are taken from each sensor.</div>
      <div class="cols">${live.map((r) => `<div class="row"><span>${esc(r.label)}<div class="sub">${esc(r.name || r.entity)}</div></span><span>${r.ok ? esc(r.state + (r.unit ? " " + r.unit : "")) : ""} ${badge(r)}</span></div>`).join("") || '<div class="sub">No sensors chosen.</div>'}</div>
      ${missing.length ? `<div class="sub" style="margin-top:8px">Not chosen: ${missing.map((r) => esc(r.label)).join(", ")}.</div>` : ""}</div>`;
  }

  _info(s) {
    const d = s.data || {}, raw = d.raw || {}, t = s.typed || {};
    return `<div class="note">Information only. It reads your tariff, solar and battery and publishes what it finds as sensors. Other integrations decide what to do with it. Updates about every ten seconds.</div>
      <div class="grid2">${this._hero(d, t)}${this._supply(d, raw, t)}${this._battery(d, raw, t)}</div>
      <div class="stack">${this._tariff(d, s, t)}${this._sources(s.sources)}</div>`;
  }

  _loadsTab(s) {
    const loads = s.loads || [], d = s.data || {}, raw = d.raw || {}, eff = num(d.effective_price);
    if (!loads.length) return `<div class="card" style="margin-top:14px"><h2>Loads</h2><div class="sub">No loads added yet. A load is any single device or circuit with its own power sensor: a CT clamp on the air conditioners, a smart plug, a sub-meter. Add them in Settings and they appear here with what each is drawing and what it costs to run.</div>
      <div class="actions"><button class="bt on" data-act="tab" data-tab="settings">Add loads in Settings</button></div></div>`;
    const house = num(raw.house_w), ok = loads.filter((l) => l.ok), metered = ok.reduce((a, l) => a + l.watts, 0);
    const rest = house === null ? null : house - metered, scale = Math.max(house || 0, metered, 1);
    const perHour = (w) => (eff === null ? "n/a" : (w / 1000 * eff).toFixed(1) + "p/h");
    const rows = loads.slice().sort((a, b) => (b.watts ?? -1) - (a.watts ?? -1)).map((l) => `<div class="row"><span>${esc(l.name)}<div class="sub">${esc(l.entity)}</div>
        ${l.ok ? `<div class="bar" style="margin-top:4px"><i style="width:${Math.max(0, Math.min(100, (l.watts / scale) * 100))}%;background:#1565c0"></i></div>` : ""}</span>
        <span style="text-align:right">${l.ok ? `<b>${esc(watts(l.watts))}</b><div class="sub">${esc(perHour(l.watts))} at ${esc(pence(eff))}</div>` : `<span class="badge bad">not available</span>`}</span></div>`).join("");
    return `<div class="note">Individual loads with their own power sensor. Their power is part of the house load, not extra to it.</div>
      <div class="grid2">
        <div class="card"><h2>Where the house load goes</h2>
          <div class="row"><span>House load<div class="sub">Everything the house is drawing, not including power into the battery</div></span><b>${esc(watts(house))}</b></div>
          <div class="row"><span>Metered loads<div class="sub">The loads listed here</div></span><b>${esc(watts(metered))}</b></div>
          <div class="row"><span>Everything else<div class="sub">${rest !== null && rest < 0 ? "Below zero: the sensors disagree a little, or a metered load is also being counted elsewhere" : "Not metered individually"}</div></span><b>${rest === null ? "n/a" : esc(watts(Math.max(0, rest)))}</b></div>
          <div class="sub" style="margin-top:6px">Cost per hour uses the price of the next unit, ${esc(pence(eff))}.</div></div>
        <div class="card"><div class="hdr"><h2>Metered loads</h2><button class="bt" data-act="tab" data-tab="settings">Change</button></div>${rows}</div></div>`;
  }

  _loadRow(l) {
    return `<div class="frow loadrow"><input type="text" data-load="name" maxlength="40" placeholder="Name, e.g. A/C lounge" value="${esc(l.name || "")}" style="flex:1;min-width:110px"><select data-k="load_entity" data-cur="${esc(l.entity || "")}" style="max-width:230px;font:inherit;font-size:13px"></select><button class="bt" data-act="rmload">Remove</button></div>`;
  }

  _loadsSection(o) {
    const m = this._msg && this._msg.sec === "loads" ? `<span class="msg ${this._msg.ok ? "ok" : "bad"}">${esc(this._msg.text)}</span>` : "";
    return `<div class="card" data-sec="loads"><h2>Loads</h2><div class="sub">Power sensors of individual loads: a CT clamp on the air conditioners, a smart plug, a sub-meter. Give each a name. Any sensor in W or kW works. They are shown on the Loads tab.</div>
      <div class="loadlist">${(o.loads || []).map((l) => this._loadRow(l)).join("")}</div>
      <div class="actions"><button class="bt" data-act="addload">Add a load</button><button class="bt on" data-act="save" data-sec="loads">Save</button>${m}</div></div>`;
  }

  _settingsTab(s) {
    const o = s.options || {};
    return `<div class="note">Everything Energy Advisor works from. Saving a section reloads Energy Advisor for a few seconds. It only ever reads these sensors.
      <label style="margin-left:12px;white-space:nowrap"><input type="checkbox" data-act="showall" ${this._showAll ? "checked" : ""}> Show all sensors in the lists</label></div>
      <div class="grid2">${SECTIONS.map((sec) => this._section(sec, o)).join("")}${this._loadsSection(o)}</div>`;
  }

  _modalHtml(s) {
    const o = s.options || {}, m = this._msg && this._msg.sec === "rates" ? `<span class="msg bad">${esc(this._msg.text)}</span>` : "";
    return `<div class="overlay" data-act="close"><div class="card pop" data-sec="rates"><h2>Edit rates</h2>
      <div class="sub">The rates and the hours they apply to, in pence per kWh. Used because no supplier sensor is chosen.</div>${this._fields(RATE_FIELDS, o)}
      <div class="actions"><button class="bt on" data-act="save" data-sec="rates">Save</button><button class="bt" data-act="close">Cancel</button>${m}</div></div></div>`;
  }

  _render(force = false) {
    if (!force && this._rendered && (this._modal || this._tab === "settings")) return; // never redraw under someone who is typing
    const root = this.shadowRoot;
    const css = `<style>
      :host{display:block;padding:16px;color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,system-ui,sans-serif);box-sizing:border-box}
      h1{margin:0;font-size:22px;font-weight:500} h2{margin:0 0 6px;font-size:16px;font-weight:500}
      .wrap{max-width:1100px;margin:0 auto} .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;margin-top:14px}
      .stack{display:flex;flex-direction:column;gap:14px;margin-top:14px} .cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));column-gap:28px} .cols .row:first-child{border-top:1px solid var(--divider-color,#ddd)}
      .top{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:4px} .tabs{display:flex;gap:4px;margin-left:auto}
      .tab{border:0;background:transparent;color:var(--secondary-text-color);font:inherit;font-size:14px;padding:8px 16px;border-radius:18px;cursor:pointer}
      .tab.on{background:var(--primary-color,#03a9f4);color:#fff}
      .card{background:var(--card-background-color,#fff);border-radius:12px;padding:14px 16px;box-shadow:var(--ha-card-box-shadow,0 1px 3px rgba(0,0,0,.2))}
      .hdr{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .sub{font-size:12px;color:var(--secondary-text-color);margin:2px 0 6px;line-height:1.35}
      .row{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:6px 0;border-top:1px solid var(--divider-color,#ddd)} .row>span:first-child{flex:1}
      .row:first-of-type{border-top:0} .row b{white-space:nowrap}
      .frow{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:7px 0;border-top:1px solid var(--divider-color,#ddd)} .frow label{flex:1}
      .frow select{max-width:230px;font:inherit;font-size:13px} .frow input{font:inherit}
      .actions{display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap}
      .bt{border:1px solid var(--divider-color,#ccc);background:transparent;color:var(--primary-text-color);font:inherit;font-size:13px;border-radius:16px;padding:6px 16px;cursor:pointer}
      .bt.on{background:var(--primary-color,#03a9f4);border-color:var(--primary-color,#03a9f4);color:#fff}
      .msg{font-size:13px} .msg.ok{color:#2e7d32} .msg.bad{color:#c62828}
      .big{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap} .price{font-size:44px;font-weight:600;line-height:1} .unit{font-size:16px;color:var(--secondary-text-color)}
      .chip{color:#fff;border-radius:14px;padding:3px 12px;font-size:13px;font-weight:500;margin-left:auto}
      .bar{height:8px;border-radius:4px;background:var(--divider-color,#ddd);overflow:hidden;margin:0 0 4px} .bar i{display:block;height:100%}
      .strip{position:relative;display:flex;height:18px;border-radius:9px;overflow:hidden;margin:8px 0 2px} .strip i{display:block;height:100%}
      .strip b{position:absolute;top:-2px;width:2px;height:22px;background:var(--primary-text-color)}
      .ticks{display:flex;justify-content:space-between;font-size:10px;color:var(--secondary-text-color);margin-bottom:4px}
      .meter{position:relative;height:16px;border-radius:8px;background:var(--divider-color,#ddd);margin:6px 0 4px;overflow:visible}
      .meter i{position:absolute;left:0;top:0;height:100%;background:#2e7d32;border-radius:8px}
      .meter u{position:absolute;top:-3px;width:2px;height:22px;background:#c62828;text-decoration:none} .meter s{position:absolute;top:-3px;width:2px;height:22px;background:#f9a825;text-decoration:none}
      .legend{display:flex;gap:16px;font-size:12px;color:var(--secondary-text-color);margin-bottom:6px;flex-wrap:wrap} .legend u,.legend s{display:inline-block;width:10px;height:3px;vertical-align:middle;text-decoration:none}
      .legend u{background:#c62828}.legend s{background:#f9a825}
      .badge{font-size:11px;border-radius:10px;padding:2px 8px;color:#fff;margin-left:6px} .badge.ok{background:#2e7d32}.badge.bad{background:#c62828}
      .tag{font-size:10px;font-weight:400;border-radius:8px;padding:1px 6px;margin-left:4px;background:var(--divider-color,#ddd);color:var(--secondary-text-color)} .tag.live{background:#2e7d32;color:#fff}
      .sugg{border:1px dashed var(--primary-color,#03a9f4);border-radius:8px;padding:8px 10px;margin:6px 0}
      .lnk{color:var(--primary-color,#03a9f4)}
      .chart{width:100%;height:auto} .chart text{font-size:11px;fill:var(--secondary-text-color)} .chart .grid{stroke:var(--divider-color,#ddd);stroke-width:.5} .chart .zero{stroke:var(--secondary-text-color);stroke-width:.8;stroke-dasharray:3 3}
      .note{font-size:13px;color:var(--secondary-text-color);margin:2px 0 0}
      .overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:20;padding:16px}
      .pop{width:100%;max-width:480px;max-height:90vh;overflow:auto}
    </style>`;
    const tabs = `<div class="top"><h1>Energy Advisor</h1><div class="tabs"><button class="tab ${this._tab === "info" ? "on" : ""}" data-act="tab" data-tab="info">Info</button><button class="tab ${this._tab === "loads" ? "on" : ""}" data-act="tab" data-tab="loads">Loads</button><button class="tab ${this._tab === "settings" ? "on" : ""}" data-act="tab" data-tab="settings">Settings</button></div></div>`;
    let body;
    if (this._error && !this._status) body = `<div class="card"><div class="sub">${esc(this._error)}</div></div>`;
    else if (!this._status) body = `<div class="sub">Loading...</div>`;
    else body = this._tab === "settings" ? this._settingsTab(this._status) : this._tab === "loads" ? this._loadsTab(this._status) : this._info(this._status);
    root.innerHTML = css + `<div class="wrap">${tabs}${body}</div>` + (this._modal && this._status ? this._modalHtml(this._status) : "");
    this._rendered = true;
    this._fillSelects();
    this._applySupplier();
  }

  /* With a supplier import-rate sensor chosen the typed tariff is not used, so it is hidden (and the battery's night rate shown instead). */
  _applySupplier() {
    const val = (k) => { const e = this.shadowRoot.querySelector(`[data-k="${k}"]`); return e ? e.value : null; };
    if (val("rates_sensor") === null) return;
    const sched = !!val("rates_sensor") || this._autoSched();
    this.shadowRoot.querySelectorAll("[data-hide-if-supplier]").forEach((e) => { e.style.display = sched ? "none" : ""; });
  }
}
customElements.define("energy-advisor-panel", EnergyAdvisorPanel);
