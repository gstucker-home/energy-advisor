/* Energy Advisor page. Info tab: what it knows right now, and why. Supplier tab: the supplier's own data. Settings tab: the sensors and values it works from. */
import { solarMethods } from "./energy-advisor-solar.js?v=9";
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
  { id: "energy", title: "Solar and storage energy totals", note: "The kWh counters behind the Solar tab's energy balance. Leave them empty to use the ones the Home Assistant Energy dashboard already has. They must be energy counters that Home Assistant keeps long-term statistics for.", fields: [
    { k: "solar_energy_sensor", t: "ent", dom: ["sensor"], l: "Solar generated" },
    { k: "grid_import_energy_sensor", t: "ent", dom: ["sensor"], l: "Grid import" },
    { k: "grid_export_energy_sensor", t: "ent", dom: ["sensor"], l: "Grid export" },
    { k: "battery_charge_energy_sensor", t: "ent", dom: ["sensor"], l: "Battery charged" },
    { k: "battery_discharge_energy_sensor", t: "ent", dom: ["sensor"], l: "Battery discharged" },
  ] },
  { id: "usage", title: "Previous-day usage", note: "Optional. Yesterday's totals in kWh, passed on to other integrations.", fields: [
    { k: "gas_meter_sensor", t: "ent", dom: ["sensor"], l: "Gas used yesterday" },
    { k: "electricity_meter_sensor", t: "ent", dom: ["sensor"], l: "Electricity used yesterday" },
  ] },
];

/* Which kind of entity each sensor field can use, so a dropdown offers a handful of sensors and not every entity in Home Assistant. */
const FILTER = { import_rate_sensor: "price", export_rate_sensor: "price", gas_rate_sensor: "price", offpeak_sensor: "flag", rates_sensor: "schedule",
  battery_soc: "percent", battery_power_sensor: "power", battery_capacity_sensor: "energy", battery_max_sensor: "power", solar_power_sensor: "power", house_power_sensor: "power",
  grid_power_sensor: "power", solar_energy_sensor: "energy", grid_import_energy_sensor: "energy", grid_export_energy_sensor: "energy", battery_charge_energy_sensor: "energy", battery_discharge_energy_sensor: "energy", gas_meter_sensor: "energy", electricity_meter_sensor: "energy", load_entity: "power" };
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
    this.shadowRoot.addEventListener("change", (e) => { if (this._solarInput(e.target)) return; const a = e.target.dataset && e.target.dataset.act; if (a === "from" || a === "to") { this["_" + a] = e.target.value; if (this._from && this._to && this._from > this._to) { const t = this._from; this._from = this._to; this._to = t; } this._render(true); return; } if (e.target.dataset && (e.target.dataset.k === "import_rate_sensor" || e.target.dataset.k === "rates_sensor")) this._applySupplier(); });
  }
  set hass(h) { this._hass = h; this._tick(); }
  set narrow(_v) {}
  set panel(_v) {}
  set route(_v) {}

  /* ---------- data ---------- */
  async _tick() {
    const now = Date.now();
    if (this._tab === "supplier" && this._hass) this._loadSupplier(now);
    if (this._tab === "solar" && this._hass) this._loadSolar(now);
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

  async _loadSupplier(now = Date.now(), force = false) {
    if (this._supBusy || (!force && this._sup && now - this._supAt < 60000)) return;
    this._supBusy = true; this._supAt = now;
    try { this._sup = await this._hass.callWS({ type: "energy_advisor/supplier" }); this._supErr = null; }
    catch (e) { this._supErr = (e && e.message) || "Could not read the supplier data."; }
    this._supBusy = false;
    if (this._sup && (!this._hist || now - this._histAt > 600000)) await this._loadHistory(now);
    if (this._tab === "supplier") this._render(true);
  }

  /* Daily totals the supplier has reported. The last days are exact (Home Assistant's history, dated by the sensor's own last_reset).
     Older days come from long-term statistics, which are dated by when Home Assistant received them, so they are moved back by the delay measured where both overlap. */
  async _loadHistory(now) {
    this._histAt = now;
    const map = { ...(this._sup.history || {}) };
    const ids = Object.values(map).filter(Boolean);
    this._hist = {}; this._histNote = "";
    if (!ids.length) return;
    const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    // The supplier integration's own long-term statistics (what the Energy dashboard uses): exact dates, and they reach back to when it first imported.
    const ext = {};
    if (this._sup.platform === "octopus_energy") {
      const sid = (id) => "octopus_energy:" + id.replace(/^sensor\.octopus_energy_/, "");
      try {
        const r = await this._hass.callWS({ type: "recorder/statistics_during_period", start_time: "2015-01-01T00:00:00Z", end_time: new Date(now).toISOString(), statistic_ids: ids.map(sid), period: "day", types: ["change"] });
        for (const [k, id] of Object.entries(map)) { const out = {}; for (const x of r[sid(id)] || []) if (num(x.change) !== null && x.change > 0) out[ymd(new Date(x.start))] = x.change; if (Object.keys(out).length) ext[k] = out; }
      } catch (e) { /* fall back to the sensors' own history below */ }
    }
    let exact = {}, stats = {};
    try {
      const r = await this._hass.callWS({ type: "history/history_during_period", start_time: new Date(now - 120 * 86400000).toISOString(), end_time: new Date(now).toISOString(),
        entity_ids: ids, include_start_time_state: true, significant_changes_only: false, minimal_response: false, no_attributes: false });
      for (const [k, id] of Object.entries(map)) { if (!id) continue; const out = {}; let a = {}; for (const st of r[id] || []) { if (st.a) a = st.a; const v = num(st.s), d = String(a.last_reset || "").slice(0, 10); if (v !== null && d) out[d] = v; } exact[k] = out; }
    } catch (e) { exact = {}; }
    try {
      const r = await this._hass.callWS({ type: "recorder/statistics_during_period", start_time: new Date(now - 400 * 86400000).toISOString(), end_time: new Date(now).toISOString(), statistic_ids: ids, period: "day", types: ["change"] });
      for (const [k, id] of Object.entries(map)) { if (!id) continue; const out = {}; for (const x of r[id] || []) if (num(x.change) !== null && x.change > 0) out[ymd(new Date(x.start))] = x.change; stats[k] = out; }
    } catch (e) { stats = {}; }
    const shiftDay = (d, n) => { const t = new Date(d + "T12:00:00"); t.setDate(t.getDate() - n); return ymd(t); };
    const merged = {};
    for (const k of Object.keys(map)) {
      if (!map[k]) continue;
      const ex = { ...(ext[k] || {}), ...(exact[k] || {}) }, st = ext[k] ? {} : (stats[k] || {});
      let best = 0, bestN = -1;
      for (let lag = 0; lag <= 4; lag++) { let n = 0; for (const d of Object.keys(ex)) if (st[shiftDay(d, -lag)] !== undefined && Math.abs(st[shiftDay(d, -lag)] - ex[d]) < 0.02) n++; if (n > bestN) { bestN = n; best = lag; } }
      const out = {}; for (const [d, v] of Object.entries(st)) out[shiftDay(d, best)] = v;
      merged[k] = { ...out, ...ex };
    }
    this._hist = merged;
  }

  /* ---------- actions ---------- */
  _click(e) {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    if (this._solarAction(act, el)) return;
    if (act === "close" && el.classList.contains("overlay") && e.target !== el) return; // a click inside the pop-out must not close it
    if (act === "tab") { e.preventDefault(); this._tab = el.dataset.tab; this._msg = null; this._render(true); if (this._tab === "supplier") this._loadSupplier(Date.now(), true); if (this._tab === "solar") this._loadSolar(Date.now(), true); }
    else if (act === "usesupplier") { const sel = this.shadowRoot.getElementById("supsel"); if (sel && sel.value) this._setSupplier(sel.value); }
    else if (act === "nosupplier") this._setSupplier(null);
    else if (act === "sensors") { this._showSens = !this._showSens; this._render(true); }
    else if (act === "range") { this._rng = el.dataset.m; this._render(true); }
    else if (act === "histmode") { this._histMode = el.dataset.m; this._render(true); }
    else if (act === "rates") { this._modal = true; this._msg = null; this._render(true); }
    else if (act === "close") { this._modal = false; this._loadPop = null; this._solBig = false; this._msg = null; this._render(true); }
    else if (act === "loadhist") this._openLoadHist(el.dataset.e, el.dataset.n);
    else if (act === "loadrange" && this._loadPop) this._openLoadHist(this._loadPop.eid, this._loadPop.name, el.dataset.m);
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
    const rows = loads.slice().sort((a, b) => (b.watts ?? -1) - (a.watts ?? -1)).map((l) => `<div class="row"><span>${esc(l.name)}<div class="sub">${esc(l.entity)} · ${this._ago(l.entity)}</div>
        ${l.ok ? `<div class="bar" style="margin-top:4px"><i style="width:${Math.max(0, Math.min(100, (l.watts / scale) * 100))}%;background:#1565c0"></i></div>` : ""}</span>
        <span style="text-align:right">${l.ok ? `<b>${esc(watts(l.watts))}</b><div class="sub">${esc(perHour(l.watts))} at ${esc(pence(eff))}</div>` : `<span class="badge bad">not available</span>`}<div><button class="bt" style="margin-top:4px" data-act="loadhist" data-e="${esc(l.entity)}" data-n="${esc(l.name)}">History</button></div></span></div>`).join("");
    return `<div class="note">Individual loads with their own power sensor. Their power is part of the house load, not extra to it.</div>
      <div class="grid2">
        <div class="card"><h2>Where the house load goes</h2>
          <div class="row"><span>House load<div class="sub">Everything the house is drawing, not including power into the battery</div></span><b>${esc(watts(house))}</b></div>
          <div class="row"><span>Metered loads<div class="sub">The loads listed here</div></span><b>${esc(watts(metered))}</b></div>
          <div class="row"><span>Everything else<div class="sub">${rest !== null && rest < 0 ? "Below zero: the sensors disagree a little, or a metered load is also being counted elsewhere" : "Not metered individually"}</div></span><b>${rest === null ? "n/a" : esc(watts(Math.max(0, rest)))}</b></div>
          <div class="sub" style="margin-top:6px">Cost per hour uses the price of the next unit, ${esc(pence(eff))}.</div></div>
        <div class="card"><div class="hdr"><h2>Metered loads</h2><button class="bt" data-act="tab" data-tab="settings">Change</button></div>${rows}</div></div>`;
  }

  /* When a sensor last reported, as "updated 5 min ago". */
  _ago(eid) {
    const st = this._hass && this._hass.states[eid];
    if (!st) return "not found";
    const sec = Math.max(0, (Date.now() - new Date(st.last_updated).getTime()) / 1000);
    const t = sec < 90 ? "just now" : sec < 5400 ? Math.round(sec / 60) + " min ago" : sec < 129600 ? Math.round(sec / 3600) + " h ago" : Math.round(sec / 86400) + " days ago";
    return `<span title="${esc(new Date(st.last_updated).toLocaleString())}">updated ${t}</span>`;
  }

  async _openLoadHist(eid, name, range = "24h") {
    this._loadPop = { eid, name, range, data: null, error: null }; this._render(true);
    const day = range === "24h", days = range === "7d" ? 7 : 30, now = Date.now();
    try {
      const r = await this._hass.callWS({ type: "recorder/statistics_during_period", start_time: new Date(now - (day ? 24 * 3600000 : days * 86400000)).toISOString(), end_time: new Date(now).toISOString(), statistic_ids: [eid], period: day ? "hour" : "day", types: ["mean", "max"] });
      const unit = (this._hass.states[eid] && this._hass.states[eid].attributes.unit_of_measurement) || "W", f = /^kW$/i.test(unit) ? 1000 : 1;
      this._loadPop.data = (r[eid] || []).filter((x) => num(x.mean) !== null).map((x) => ({ t: x.start, w: x.mean * f, max: (num(x.max) ?? x.mean) * f }));
    } catch (e) { this._loadPop.error = (e && e.message) || "Could not read the history."; }
    if (this._loadPop && this._loadPop.eid === eid) this._render(true);
  }

  _loadPopHtml() {
    const lp = this._loadPop; if (!lp) return "";
    const pill = (m, t) => `<button class="bt ${lp.range === m ? "on" : ""}" data-act="loadrange" data-m="${m}">${t}</button>`;
    let body = `<div class="sub">Loading...</div>`;
    if (lp.error) body = `<div class="sub">${esc(lp.error)}</div>`;
    else if (lp.data && !lp.data.length) body = `<div class="sub">No history kept for this sensor. Home Assistant only keeps long-term history for sensors that report a measurement (power or energy).</div>`;
    else if (lp.data) {
      const day = lp.range === "24h", d = lp.data, hrsEach = day ? 1 : 24;
      const kwh = d.reduce((a, x) => a + x.w * hrsEach / 1000, 0), peak = Math.max(...d.map((x) => x.max)), avg = d.reduce((a, x) => a + x.w, 0) / d.length;
      const items = d.map((x) => { const t = new Date(x.t); return { v: day ? x.w : x.w * 24 / 1000, colour: "#1565c0", label: day ? (t.getHours() % 6 === 0 ? String(t.getHours()).padStart(2, "0") + ":00" : "") : t.getDate() + "/" + (t.getMonth() + 1), tip: day ? `${String(t.getHours()).padStart(2, "0")}:00: average ${Math.round(x.w)} W` : `${t.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}: ${(x.w * 24 / 1000).toFixed(2)} kWh` }; });
      body = `<h2 style="margin-top:6px">${day ? "Average power each hour (W)" : "Energy each day (kWh)"}</h2>${this._bars(items, { h: 170, every: day ? 1 : Math.max(1, Math.ceil(items.length / 8)) })}
        <div class="row"><span>Energy used</span><b>${kwh.toFixed(2)} kWh</b></div><div class="row"><span>Average power</span><b>${Math.round(avg)} W</b></div><div class="row"><span>Highest reading</span><b>${Math.round(peak)} W</b></div>
        <div class="sub">Worked out from Home Assistant's own long-term statistics for this sensor.</div>`;
    }
    return `<div class="overlay" data-act="close"><div class="card pop" style="max-width:640px"><div class="hdr"><h2>${esc(lp.name)}</h2><button class="bt" data-act="close">Close</button></div>
      <div class="sub">${esc(lp.eid)} · ${this._ago(lp.eid)}</div><div class="actions" style="margin:6px 0">${pill("24h", "Last 24 hours")}${pill("7d", "7 days")}${pill("30d", "30 days")}</div>${body}</div></div>`;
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


  /* ---------- Supplier tab: only what the supplier's own integration publishes ---------- */
  _t(iso) {
    const d = new Date(iso); if (isNaN(d)) return "";
    const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }), today = new Date().toDateString() === d.toDateString();
    return today ? hm : d.toLocaleDateString([], { weekday: "short" }) + " " + hm;
  }
  _hasSupplier() { const c = this._status && this._status.suppliers && this._status.suppliers.current; return !!(c && c.platform); }
  _d(iso) { const d = new Date(String(iso).length === 10 ? iso + "T12:00:00" : iso); return isNaN(d) ? "" : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }); }
  _gbp(v) { return num(v) === null ? "n/a" : "£" + num(v).toFixed(2); }
  _rateColour(p, lo, hi) { return hi - lo < 0.01 ? "#ef6c00" : p <= lo + 0.01 ? "#2e7d32" : p >= hi - 0.01 ? "#c62828" : "#ef6c00"; }

  /* Bars: items are {v, colour, tip, now}. Every n-th label is printed. */
  _bars(items, o = {}) {
    if (!items.length) return `<div class="sub">Nothing to draw yet.</div>`;
    const W = 640, H = o.h || 170, L = 40, B = 22, T = 8, n = items.length, bw = (W - L - 6) / n, max = Math.max(o.max || 0, ...items.map((i) => i.v || 0), 0.0001);
    const nice = (() => { const e = Math.pow(10, Math.floor(Math.log10(max))), f = max / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; })();
    const y = (v) => T + (H - T - B) * (1 - v / nice);
    let g = "";
    for (const f of [0, 0.5, 1]) g += `<line class="grid" x1="${L}" x2="${W}" y1="${y(nice * f)}" y2="${y(nice * f)}"/><text x="${L - 4}" y="${y(nice * f) + 4}" text-anchor="end">${(nice * f).toFixed(nice < 10 ? 1 : 0)}</text>`;
    const bars = items.map((it, i) => `<rect x="${(L + i * bw + 1).toFixed(1)}" y="${y(it.v || 0).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${Math.max(0, y(0) - y(it.v || 0)).toFixed(1)}" fill="${it.colour}"${it.now ? ' stroke="var(--primary-text-color)" stroke-width="1.5"' : ""}><title>${esc(it.tip || "")}</title></rect>`).join("");
    const step = o.every || Math.max(1, Math.ceil(n / 8));
    const lab = items.map((it, i) => (i % step === 0 && it.label ? `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(it.label)}</text>` : "")).join("");
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${g}${bars}${lab}</svg>`;
  }

  _rateChart(fuel) {
    const all = (fuel.today || []).concat(fuel.tomorrow || []);
    if (!all.length) return `<div class="sub">The supplier's integration does not list today's rates.</div>`;
    const lo = Math.min(...all.map((x) => x.p)), hi = Math.max(...all.map((x) => x.p)), now = Date.now();
    const items = all.map((x) => ({ v: x.p, colour: this._rateColour(x.p, lo, hi), now: new Date(x.s) <= now && now < new Date(x.e),
      label: new Date(x.s).getMinutes() === 0 && new Date(x.s).getHours() % 6 === 0 ? (new Date(x.s).getHours() === 0 ? this._d(x.s).split(",")[0] + " 00" : String(new Date(x.s).getHours()).padStart(2, "0") + ":00") : "",
      tip: `${this._t(x.s)} to ${this._t(x.e)}: ${x.p.toFixed(2)}p` }));
    return this._bars(items, { every: 1, h: 160 }) + `<div class="sub">${fuel.tomorrow && fuel.tomorrow.length ? "Today and tomorrow." : "Today. Tomorrow's rates are not published yet."} Green is the cheapest rate, red the dearest. The outlined bar is now.</div>`;
  }

  _fuelCard(title, f, extra = "") {
    if (!f) return "";
    const unit = (v) => (num(v) === null ? "n/a" : num(v).toFixed(2) + "p");
    const rows = [
      ["Rate now", `<b>${unit(f.now_p)}</b>${f.until ? `<div class="sub">until ${esc(this._t(f.until))}</div>` : ""}`],
      f.next_p != null ? ["Next rate", `<b>${unit(f.next_p)}</b>${f.next_from ? `<div class="sub">from ${esc(this._t(f.next_from))}</div>` : ""}`] : null,
      f.standing_p != null ? ["Standing charge", `<b>${unit(f.standing_p)}</b><div class="sub">per day</div>`] : null,
      f.day_min_p != null && Math.abs(f.day_max_p - f.day_min_p) > 0.005 ? ["Today's range", `<b>${unit(f.day_min_p)} to ${unit(f.day_max_p)}</b><div class="sub">average ${unit(f.day_avg_p)}</div>`] : null,
      f.tariff ? ["Tariff", `<b>${esc(f.tariff)}</b>`] : null,
      f.meter ? ["Meter", `<b>${esc(f.meter)}</b><div class="sub">${f.smart === false ? "Not a smart meter" : f.smart ? "Smart meter" : ""}${f.serial ? " · " + esc(f.serial) : ""}</div>`] : null,
    ].filter(Boolean).map((r) => `<div class="row"><span>${r[0]}</span><span style="text-align:right">${r[1]}</span></div>`).join("");
    return `<div class="card"><h2>${esc(title)}</h2>${extra}${rows}</div>`;
  }

  _dayTable(name, y) {
    if (!y) return "";
    return `<div class="row"><span>${esc(name)}<div class="sub">${esc(this._d(y.day))}${y.estimated ? " · estimated reading" : ""}</div></span>
      <span style="text-align:right"><b>${num(y.kwh) === null ? "n/a" : y.kwh.toFixed(2) + " kWh"}</b><div class="sub">${this._gbp(y.energy_cost)} units + ${this._gbp(y.standing)} standing = <b>${this._gbp(y.cost)}</b>${y.avg_p ? `<br>${y.avg_p.toFixed(2)}p per kWh on average` : ""}</div></span></div>`;
  }

  _yesterdayChart(y, lo, hi) {
    const slots = (y && y.slots) || [];
    if (!slots.length) return "";
    const rates = slots.map((x) => x.rate_p).filter((v) => v != null);
    const a = rates.length ? Math.min(...rates) : 0, b = rates.length ? Math.max(...rates) : 0;
    const items = slots.map((x) => ({ v: x.kwh, colour: x.rate_p == null ? "#90a4ae" : this._rateColour(x.rate_p, a, b),
      label: new Date(x.s).getMinutes() === 0 && new Date(x.s).getHours() % 6 === 0 ? String(new Date(x.s).getHours()).padStart(2, "0") + ":00" : "",
      tip: `${this._t(x.s)}: ${x.kwh.toFixed(3)} kWh${x.rate_p != null ? " at " + x.rate_p.toFixed(2) + "p = " + (x.kwh * x.rate_p).toFixed(1) + "p" : ""}` }));
    return `<h2 style="margin-top:10px">${esc(this._d(y.day))}, every half hour</h2>${this._bars(items, { every: 1, h: 150 })}<div class="sub">Units used in each half hour (kWh). The colour is that half hour's rate: green cheapest, red dearest.</div>`;
  }

  _range() {
    const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    const add = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
    const r = this._rng || "7d";
    if (r === "today") return [add(0), add(0)];
    if (r === "yesterday") return [add(-1), add(-1)];
    if (r === "7d") return [add(-6), add(0)];
    if (r === "month") return [add(-29), add(0)];
    if (r === "year") return [add(-364), add(0)];
    return [this._from || add(-29), this._to || add(0)];
  }

  _historyCard() {
    const h = this._hist || {}, mode = this._histMode || "kwh", rng = this._rng || "7d";
    const [from, to] = this._range();
    const span = Math.round((new Date(to) - new Date(from)) / 86400000) + 1;
    const key = (pre) => h[pre + "_" + (mode === "kwh" ? "kwh" : "cost")] || {};
    const monthly = span > 100, keys = [];
    for (let d = new Date(from + "T12:00:00"), end = new Date(to + "T12:00:00"); d <= end; d.setDate(d.getDate() + 1)) {
      const k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      const b = monthly ? k.slice(0, 7) : k;
      if (!keys.includes(b)) keys.push(b);
    }
    const sum = (pre) => { const src = key(pre), out = Object.fromEntries(keys.map((k) => [k, 0])), seen = {}; for (const [d, v] of Object.entries(src)) { if (d < from || d > to) continue; const b = monthly ? d.slice(0, 7) : d; out[b] += v; seen[b] = true; } return { out, seen, n: Object.keys(seen).length }; };
    const pill = (m, t) => `<button class="bt ${rng === m ? "on" : ""}" data-act="range" data-m="${m}">${t}</button>`;
    const seg = (m, t) => `<button class="bt ${mode === m ? "on" : ""}" data-act="histmode" data-m="${m}">${t}</button>`;
    const fmt = (v) => (mode === "kwh" ? v.toFixed(2) + " kWh" : this._gbp(v));
    const label = (k) => (monthly ? new Date(k + "-15T12:00:00").toLocaleDateString([], { month: "short", year: "2-digit" }) : k.slice(8) + "/" + k.slice(5, 7));
    const block = (pre, name, colour) => {
      const d = sum(pre); if (!Object.keys(key(pre)).length) return "";
      if (span === 1) { const k = keys[0]; return `<div class="row"><span>${name}<div class="sub">${esc(this._d(from))}</div></span><b>${d.seen[k] ? fmt(d.out[k]) : "Not reported yet"}</b></div>`; }
      const total = keys.reduce((a, k) => a + d.out[k], 0), days = d.n || 1;
      return `<h2 style="margin-top:8px">${name} (${mode === "kwh" ? "kWh" : "£"})</h2>${this._bars(keys.map((k) => ({ v: d.out[k], colour: colour, label: label(k), tip: `${monthly ? label(k) : this._d(k)}: ${d.seen[k] ? fmt(d.out[k]) : "not reported"}` })), { h: 150 })}
        <div class="sub">${d.n} ${monthly ? "months" : "days"} reported in this range: ${fmt(total)}${monthly ? "" : ", " + fmt(total / days) + " a day"}.</div>`;
    };
    const body = block("e", "Electricity", "#1565c0") + block("g", "Gas", "#ef6c00") + block("x", "Export", "#2e7d32");
    const none = !body ? `<div class="sub" style="margin-top:8px">Nothing reported for ${span === 1 ? "that day" : "this range"} yet. Octopus sends each day a day or two late, so the newest day is ${esc((this._sup.electricity_yesterday || {}).day ? this._d(this._sup.electricity_yesterday.day) : "not known")}.</div>` : "";
    const custom = rng === "custom" ? `<div class="actions" style="margin:8px 0 0"><label class="sub" style="margin:0">From <input type="date" data-act="from" value="${esc(from)}"></label><label class="sub" style="margin:0">To <input type="date" data-act="to" value="${esc(to)}"></label></div>` : "";
    return `<div class="card"><div class="hdr"><h2>History</h2><span>${seg("kwh", "Units used")} ${seg("cost", "Daily bill")}</span></div>
      <div class="actions" style="margin:6px 0">${pill("today", "Today")}${pill("yesterday", "Yesterday")}${pill("7d", "Last 7 days")}${pill("month", "Last month")}${pill("year", "Last year")}${pill("custom", "Custom")}</div>${custom}${body}${none}
      <div class="sub" style="margin-top:8px">Dates are the day the energy was used, from the supplier integration's own long-term statistics.${monthly ? " A long range is added up by month." : ""}</div></div>`;
  }

  _supplierTab() {
    const s = this._sup;
    if (this._supErr && !s) return `<div class="card" style="margin-top:14px"><div class="sub">${esc(this._supErr)}</div></div>`;
    if (!s) return `<div class="sub" style="margin-top:14px">Loading...</div>`;
    if (!s.found) return `<div class="card" style="margin-top:14px"><h2>Energy supplier</h2><div class="sub">No supplier sensor is chosen. Pick the import rate sensor from your supplier's integration and this page fills in.</div>
      <div class="actions"><button class="bt on" data-act="tab" data-tab="settings">Choose in Settings</button></div></div>`;
    const sens = (s.sensors || []).map((x) => `<div class="row"><span>${esc(x.label)}</span><span class="sub" style="margin:0;text-align:right">${esc(x.entity)}</span></div>`).join("");
    const head = `<div class="card"><div class="hdr"><h2>${esc(s.supplier || "Energy supplier")}</h2><button class="bt" data-act="tab" data-tab="settings">Change</button></div>
      <div class="sub">Integration: <b>${esc(s.integration || "unknown")}</b>${s.account ? ` · account entry: ${esc(s.account)}` : ""}</div><div class="actions" style="margin:6px 0 0"><button class="bt" data-act="sensors">${this._showSens ? "Hide sensors used" : "Sensors used"}</button></div>${this._showSens ? sens : ""}</div>`;
    const e = s.electricity, g = s.gas, x = s.export;
    const low = e && e.low_rate_now != null ? `<div class="sub" style="margin-bottom:4px">${e.low_rate_now ? `<span class="badge ok">Low rate now</span>${e.low_rate_until ? " until " + esc(this._t(e.low_rate_until)) : ""}` : `<span class="badge" style="background:#ef6c00">Standard rate</span>${e.low_rate_next ? " low rate from " + esc(this._t(e.low_rate_next)) : ""}`}</div>` : "";
    const rateCard = e ? `<div class="card"><h2>Electricity rates</h2>${this._rateChart(e)}</div>` : "";
    const y = s.electricity_yesterday, gy = s.gas_yesterday;
    const xy = s.export_yesterday;
    const xrow = x ? (xy ? `<div class="row"><span>Export<div class="sub">${esc(this._d(xy.day))}</div></span><span style="text-align:right"><b>${num(xy.kwh) === null ? "n/a" : xy.kwh.toFixed(2) + " kWh"}</b><div class="sub">earned ${this._gbp(xy.cost)}</div></span></div>`
      : `<div class="row"><span>Export<div class="sub">No latest-day export reading from Octopus yet. Earlier days are in History below.</div></span><b>Not reported</b></div>`) : "";
    const bill = y || gy ? `<div class="card"><h2>Latest day reported</h2><div class="sub">The newest full day the supplier has sent, normally a day or two behind.</div>${this._dayTable("Electricity", y)}${this._dayTable("Gas", gy)}${xrow}${this._yesterdayChart(y)}</div>` : "";
    const ex = s.extras ? `<div class="card"><h2>Octoplus</h2>${s.extras.spins && Object.keys(s.extras.spins).length ? `<div class="row"><span>Wheel of Fortune spins</span><b>${Object.entries(s.extras.spins).map(([k, v]) => v + " " + k).join(", ")}</b></div>` : ""}
      ${s.extras.power_down ? `<div class="row"><span>Power Down event<div class="sub">${s.extras.power_down_events ? s.extras.power_down_events.available + " available, " + s.extras.power_down_events.joined + " joined" : ""}</div></span><b>${s.extras.power_down.on ? "Happening now" : "None now"}</b></div>` : ""}</div>` : "";
    const miss = (s.missing || []).length ? `<div class="note" style="margin-top:14px">${(s.missing || []).map(esc).join("<br>")}</div>` : "";
    return `<div class="stack" style="margin-top:14px">${head}
      <div class="grid3">${this._fuelCard("Electricity", e, low)}${this._fuelCard("Export", x)}${this._fuelCard("Gas", g)}</div>
      ${rateCard}${bill}${this._historyCard()}${ex}</div>${miss}`;
  }

  _supplierSection(s) {
    const sp = s.suppliers || {}, cur = sp.current, avail = sp.available || [];
    const m = this._msg && this._msg.sec === "supplier" ? `<span class="msg ${this._msg.ok ? "ok" : "bad"}">${esc(this._msg.text)}</span>` : "";
    const opts = avail.map((a) => `<option value="${esc(a.platform)}" ${cur && cur.platform === a.platform ? "selected" : ""}>${esc(a.label)}</option>`).join("");
    const pick = avail.length ? `<div class="frow"><label>${cur ? "Change to" : "Supplier integration"}<div class="sub">Energy supplier integrations found in Home Assistant. Its rate, low-rate and meter sensors are filled in for you below.</div></label><span><select id="supsel">${opts}</select></span></div>`
      : `<div class="sub">No energy supplier integration found in Home Assistant yet.</div>`;
    return `<div class="card" data-sec="supplier"><h2>Energy supplier</h2>
      <div class="sub">${cur ? `In use: <b>${esc(cur.label)}</b>. It has its own Supplier tab.` : "None in use. Add one and a Supplier tab appears."}</div>${pick}
      <div class="actions">${avail.length ? `<button class="bt on" data-act="usesupplier">${cur ? "Use this instead" : "Use it"}</button>` : ""}
        <a class="bt" href="/config/integrations/dashboard" style="text-decoration:none">Add an integration</a>${cur ? `<button class="bt" data-act="nosupplier">Stop using it</button>` : ""}${m}</div></div>`;
  }

  async _setSupplier(platform) {
    try {
      await this._hass.callWS({ type: "energy_advisor/supplier_setup", platform });
      this._msg = { sec: "supplier", ok: true, text: "Saved. Energy Advisor is reloading, this takes a few seconds." }; this._sup = null; this._render(true);
      await new Promise((r) => setTimeout(r, 5000)); await this._load();
      this._msg = { sec: "supplier", ok: true, text: "Saved." }; this._render(true);
    } catch (e) { this._msg = { sec: "supplier", ok: false, text: (e && e.message) || "Could not save." }; this._render(true); }
  }

  _settingsTab(s) {
    const o = s.options || {};
    return `<div class="note">Everything Energy Advisor works from. Saving a section reloads Energy Advisor for a few seconds. It only ever reads these sensors.
      <label style="margin-left:12px;white-space:nowrap"><input type="checkbox" data-act="showall" ${this._showAll ? "checked" : ""}> Show all sensors in the lists</label></div>
      <div class="grid2">${this._supplierSection(s)}${SECTIONS.map((sec) => this._section(sec, o)).join("")}${this._loadsSection(o)}</div>`;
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
      .wrap{max-width:1100px;margin:0 auto} .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;margin-top:14px} .grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px}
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
      .house{width:100%;height:auto;max-height:420px} .house text{font-family:inherit} .hl-n{font-size:17px;font-weight:500;fill:var(--primary-text-color)} .hl-v{font-size:26px;font-weight:600;fill:var(--primary-text-color)} .hl-s{font-size:16px;font-weight:400;fill:var(--secondary-text-color)} .hl-chip{font-size:13px;font-weight:600}
      .ln{fill:none;stroke-width:2;stroke-dasharray:5 5;opacity:.35} .ln.flow{opacity:1;animation:dash 1s linear infinite} @keyframes dash{to{stroke-dashoffset:-20}}
      .sk-n{font-size:15px;font-weight:500;fill:var(--primary-text-color)} .sk-v{font-size:16px;font-weight:600;fill:var(--primary-text-color)} .sk-l{font-size:12px;fill:var(--secondary-text-color)} .sk-h{font-size:13px;font-weight:600;fill:var(--secondary-text-color)}
      .gwrap{position:relative} .ptip{position:absolute;pointer-events:none;background:var(--card-background-color,#fff);border-radius:8px;padding:8px 10px;font-size:13px;box-shadow:0 2px 10px rgba(0,0,0,.35);min-width:170px;z-index:5} .ptip div{display:flex;align-items:center;gap:6px} .ptip b{margin-left:auto;padding-left:14px} .ptip i,.legend i{display:inline-block;width:9px;height:9px;border-radius:50%} .legend i{margin-right:5px}
      .overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:20;padding:16px}
      .pop{width:100%;max-width:480px;max-height:90vh;overflow:auto}
    </style>`;
    const tabs = `<div class="top"><h1>Energy Advisor</h1><div class="tabs"><button class="tab ${this._tab === "info" ? "on" : ""}" data-act="tab" data-tab="info">Info</button><button class="tab ${this._tab === "loads" ? "on" : ""}" data-act="tab" data-tab="loads">Loads</button>${this._hasSupplier() ? `<button class="tab ${this._tab === "supplier" ? "on" : ""}" data-act="tab" data-tab="supplier">Supplier</button>` : ""}${this._hasSolar() ? `<button class="tab ${this._tab === "solar" ? "on" : ""}" data-act="tab" data-tab="solar">Solar</button>` : ""}<button class="tab ${this._tab === "settings" ? "on" : ""}" data-act="tab" data-tab="settings">Settings</button></div></div>`;
    if (this._tab === "supplier" && this._status && !this._hasSupplier()) this._tab = "info";
    if (this._tab === "solar" && this._status && !this._hasSolar()) this._tab = "info";
    let body;
    if (this._error && !this._status) body = `<div class="card"><div class="sub">${esc(this._error)}</div></div>`;
    else if (!this._status) body = `<div class="sub">Loading...</div>`;
    else body = this._tab === "settings" ? this._settingsTab(this._status) : this._tab === "loads" ? this._loadsTab(this._status) : this._tab === "supplier" ? this._supplierTab() : this._tab === "solar" ? this._solarTab() : this._info(this._status);
    root.innerHTML = css + `<div class="wrap">${tabs}${body}</div>` + (this._modal && this._status ? this._modalHtml(this._status) : "") + this._loadPopHtml();
    this._rendered = true;
    this._fillSelects();
    this._applySupplier();
    if (this._tab === "solar") this._solarAfterRender();
  }

  /* With a supplier import-rate sensor chosen the typed tariff is not used, so it is hidden (and the battery's night rate shown instead). */
  _applySupplier() {
    const val = (k) => { const e = this.shadowRoot.querySelector(`[data-k="${k}"]`); return e ? e.value : null; };
    if (val("rates_sensor") === null) return;
    const sched = !!val("rates_sensor") || this._autoSched();
    this.shadowRoot.querySelectorAll("[data-hide-if-supplier]").forEach((e) => { e.style.display = sched ? "none" : ""; });
  }
}
Object.assign(EnergyAdvisorPanel.prototype, solarMethods);
customElements.define("energy-advisor-panel", EnergyAdvisorPanel);
