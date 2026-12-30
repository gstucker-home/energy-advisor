/* Energy Advisor page: what it knows right now, and why. Read-only: nothing here changes anything. */
const REFRESH_MS = 10000, HISTORY_MS = 300000;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const pence = (v) => (num(v) === null ? "n/a" : num(v).toFixed(2) + "p");
const watts = (v) => (num(v) === null ? "n/a" : Math.round(num(v)).toLocaleString() + " W");
const pct = (v) => (num(v) === null ? "n/a" : num(v).toFixed(1) + "%");
const hours = (v) => (num(v) === null ? "n/a" : num(v) >= 48 ? "more than 2 days" : num(v).toFixed(1) + " h");
const BAND = { night: "cheap window, night rate", day: "day rate", peak: "peak rate" };
const SOURCE = {
  grid_offpeak: ["Cheap grid power", "It is the cheap window, so the grid itself is the cheap supply."],
  solar: ["Solar", "Solar generation is covering the house and has some to spare."],
  battery: ["Battery", "The battery can carry more load above its protected charge."],
  solar_battery: ["Solar and battery", "Solar plus the battery's output above its protected charge."],
  grid_expensive: ["Expensive grid power", "No cheap supply is spare: the next watt comes from the grid at the full rate."],
};
const LEVEL = { cheap: ["Cheap", "#2e7d32"], normal: ["Normal", "#b26a00"], expensive: ["Expensive", "#c62828"] };

class EnergyAdvisorPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._status = null; this._hist = null; this._lastStatus = 0; this._lastHist = 0; this._busy = false; this._error = null;
  }
  set hass(h) { this._hass = h; this._tick(); }
  set narrow(_v) {}
  set panel(_v) {}
  set route(_v) {}

  async _tick() {
    const now = Date.now();
    if (this._busy || !this._hass) return;
    if (this._status && now - this._lastStatus < REFRESH_MS) return;
    this._busy = true; this._lastStatus = now;
    try { this._status = await this._hass.callWS({ type: "energy_advisor/status" }); this._error = null; }
    catch (e) { this._error = (e && e.message) || "Energy Advisor is not set up."; }
    if (this._status && now - this._lastHist > HISTORY_MS) { this._lastHist = now; await this._loadHistory(); }
    this._busy = false;
    this._render();
  }

  async _loadHistory() {
    const ents = this._status.entities || {}, ids = [ents.effective_price, ents.headroom_w].filter(Boolean);
    if (!ids.length) { this._hist = null; return; }
    const end = new Date(), start = new Date(end.getTime() - 24 * 3600 * 1000);
    try {
      const r = await this._hass.callWS({ type: "history/history_during_period", start_time: start.toISOString(), end_time: end.toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false });
      const ts = (x) => { const v = x.lu ?? x.last_updated; return typeof v === "number" ? v * 1000 : Date.parse(v); };
      const pts = (rows) => (rows || []).map((x) => ({ t: ts(x), v: num(x.s ?? x.state) })).filter((p) => p.v !== null && p.t);
      this._hist = { start: start.getTime(), end: end.getTime(), price: pts(r[ents.effective_price]), head: pts(r[ents.headroom_w]) };
    } catch (_e) { this._hist = null; }
  }

  /* ---------- pieces ---------- */
  _hero(d, t) {
    const lvl = LEVEL[d.price_level] || ["Unknown", "#757575"], src = SOURCE[d.cheap_source] || [d.cheap_source || "Unknown", ""];
    const avail = d.cheap_power_available;
    return `<div class="card hero"><div class="big"><span class="price">${esc(num(d.effective_price) === null ? "n/a" : num(d.effective_price).toFixed(2))}</span><span class="unit">p/kWh</span>
        <span class="chip" style="background:${lvl[1]}">${esc(lvl[0])}</span></div>
      <div class="sub">What the next unit of electricity costs right now. The grid charges ${esc(pence(d.grid_price))} (${esc(BAND[d.band] || d.band || "unknown")}).</div>
      <div class="row"><span>Cheap power available</span><b>${avail === true ? "Yes" : avail === false ? "No" : "Unknown"}</b></div>
      <div class="row"><span>Where it comes from<div class="sub">${esc(src[1])}</div></span><b>${esc(src[0])}</b></div>
      <div class="row"><span>Cheap window starts in<div class="sub">${d.hours_until_cheap === 0 ? "It is on now" : "Nightly, " + esc(String(t.night_start || "").slice(0, 5)) + " to " + esc(String(t.night_end || "").slice(0, 5))}</div></span><b>${d.hours_until_cheap === 0 ? "now" : esc(hours(d.hours_until_cheap))}</b></div></div>`;
  }

  _supply(d, raw, t) {
    const supply = num(d.cheap_supply_w), load = num(raw.house_w), head = num(d.headroom_w), solar = num(raw.solar_w);
    const night = d.cheap_source === "grid_offpeak";
    const scale = Math.max(night ? (load || 0) * 1.5 : supply || 0, load || 0, 1) * 1.08;
    const bar = (v, color) => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, ((v || 0) / scale) * 100))}%;background:${color}"></i></div>`;
    return `<div class="card"><h2>Cheap power and the house</h2>
      <div class="sub">Cheap supply is solar plus the battery's output above its protected charge (or the whole grid in the cheap window). Headroom is what is left after the house load.</div>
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
      <div class="sub">Optional loads may only use the battery above the protected level. It is the reserve plus enough to run the house on typical load (${esc(String(t.typical_load_w))} W) until the cheap window returns. Essential loads may use it down to the reserve.</div>
      <div class="row"><span>Now</span><b>${esc(state)}</b></div>
      <div class="row"><span>Usable above the reserve</span><b>${usable === null ? "n/a" : usable.toFixed(1) + " kWh"}${cap ? " of " + cap.toFixed(1) + " kWh" : ""}</b></div>
      <div class="row"><span>Runway at the current draw<div class="sub">Charge above the reserve, shared out over the net house draw</div></span><b>${d.battery_runway_h === null || d.battery_runway_h === undefined ? "no draw on the battery" : esc(hours(d.battery_runway_h))}</b></div></div>`;
  }

  _prices(d, t) {
    const bat = t.battery_enabled ? num(t.rate_night) / (num(t.battery_roundtrip ?? 90) / 100) : null;
    return `<div class="card"><h2>Prices</h2>
      <div class="row"><span>Grid, right now</span><b>${esc(pence(d.grid_price))}</b></div>
      <div class="row"><span>Effective, the next unit<div class="sub">After solar and battery</div></span><b>${esc(pence(d.effective_price))}</b></div>
      <div class="row"><span>Solar, worth<div class="sub">The export rate, because that is what unused solar earns</div></span><b>${esc(pence(d.export_price))}</b></div>
      <div class="row"><span>Battery, per unit<div class="sub">Charged at the night rate, less the round-trip loss</div></span><b>${bat === null ? "n/a" : esc(pence(bat))}</b></div>
      <div class="row"><span>Gas</span><b>${esc(pence(d.gas_price))}</b></div>
      <div class="sub">The level is Cheap at or below ${esc(pence(t.cheap_below))} and Expensive at or above ${esc(pence(t.expensive_above))}.</div></div>`;
  }

  _sources(rows, t) {
    const live = (rows || []).filter((r) => r.set), missing = (rows || []).filter((r) => !r.set);
    const badge = (r) => `<span class="badge ${r.ok ? "ok" : "bad"}">${r.ok ? "OK" : "not available"}</span>`;
    return `<div class="card"><h2>Sensors in use</h2>
      <div class="sub">Energy Advisor only reads these. Units are taken from each sensor. Where a rate sensor is not chosen, the typed tariff is used: day ${esc(pence(t.rate_day))}, night ${esc(pence(t.rate_night))}, export ${esc(pence(t.rate_export))}, gas ${esc(pence(t.gas_price))}.</div>
      ${live.map((r) => `<div class="row"><span>${esc(r.label)}<div class="sub">${esc(r.name || r.entity)}</div></span><span>${r.ok ? esc(r.state + (r.unit ? " " + r.unit : "")) : ""} ${badge(r)}</span></div>`).join("") || '<div class="sub">No sensors chosen.</div>'}
      ${missing.length ? `<div class="sub" style="margin-top:8px">Not chosen: ${missing.map((r) => esc(r.label)).join(", ")}.</div>` : ""}</div>`;
  }

  _chart(title, note, pts, h, colour, area, unit) {
    if (!h || !pts.length) return `<div class="card"><h2>${esc(title)}</h2><div class="sub">No history yet.</div></div>`;
    const W = 400, H = 150, L = 40, R = 8, T = 8, B = 20, x0 = h.start, x1 = h.end;
    const vs = pts.map((p) => p.v), lo = Math.min(0, ...vs), hi = Math.max(...vs, lo + 1), pad = (hi - lo) * 0.08;
    const X = (t) => L + ((Math.max(x0, Math.min(x1, t)) - x0) / (x1 - x0)) * (W - L - R), Y = (v) => T + (1 - (v - lo + pad * 0) / (hi - lo + pad)) * (H - T - B);
    let d = ""; pts.forEach((p, i) => { d += (i ? `L${X(p.t).toFixed(1)},${Y(pts[i - 1].v).toFixed(1)}` : `M${X(Math.max(x0, p.t)).toFixed(1)},${Y(p.v).toFixed(1)}`) + `L${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`; });
    const last = pts[pts.length - 1]; d += `L${X(x1).toFixed(1)},${Y(last.v).toFixed(1)}`;
    const fill = area ? `<path d="${d}L${X(x1).toFixed(1)},${Y(0).toFixed(1)}L${X(pts[0].t).toFixed(1)},${Y(0).toFixed(1)}Z" fill="${colour}" opacity=".18"/>` : "";
    const ticks = [0, 6, 12, 18, 24].map((k) => { const t = x0 + (k / 24) * (x1 - x0), lab = new Date(t).toTimeString().slice(0, 2) + ":00"; return `<text x="${X(t).toFixed(1)}" y="${H - 5}" text-anchor="middle">${lab}</text>`; }).join("");
    const yl = [lo, (lo + hi) / 2, hi].map((v) => `<text x="${L - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${Math.round(v)}</text><line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="grid"/>`).join("");
    const zero = lo < 0 ? `<line x1="${L}" x2="${W - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="zero"/>` : "";
    return `<div class="card"><h2>${esc(title)}</h2><div class="sub">${esc(note)}</div><svg viewBox="0 0 ${W} ${H}" class="chart">${yl}${zero}${fill}<path d="${d}" fill="none" stroke="${colour}" stroke-width="2"/>${ticks}</svg><div class="sub" style="text-align:right">${esc(unit)}, last 24 hours</div></div>`;
  }

  _render() {
    const root = this.shadowRoot;
    const css = `<style>
      :host{display:block;padding:16px;color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,system-ui,sans-serif);box-sizing:border-box}
      h1{margin:0 0 4px;font-size:22px;font-weight:500} h2{margin:0 0 6px;font-size:16px;font-weight:500}
      .wrap{max-width:1100px;margin:0 auto} .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;margin-top:14px}
      .card{background:var(--card-background-color,#fff);border-radius:12px;padding:14px 16px;box-shadow:var(--ha-card-box-shadow,0 1px 3px rgba(0,0,0,.2))}
      .sub{font-size:12px;color:var(--secondary-text-color);margin:2px 0 6px;line-height:1.35}
      .row{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:6px 0;border-top:1px solid var(--divider-color,#ddd)} .row>span:first-child{flex:1}
      .row:first-of-type{border-top:0} .row b{white-space:nowrap}
      .big{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap} .price{font-size:44px;font-weight:600;line-height:1} .unit{font-size:16px;color:var(--secondary-text-color)}
      .chip{color:#fff;border-radius:14px;padding:3px 12px;font-size:13px;font-weight:500;margin-left:auto}
      .bar{height:8px;border-radius:4px;background:var(--divider-color,#ddd);overflow:hidden;margin:0 0 4px} .bar i{display:block;height:100%}
      .meter{position:relative;height:16px;border-radius:8px;background:var(--divider-color,#ddd);margin:6px 0 4px;overflow:visible}
      .meter i{position:absolute;left:0;top:0;height:100%;background:#2e7d32;border-radius:8px}
      .meter u{position:absolute;top:-3px;width:2px;height:22px;background:#c62828;text-decoration:none} .meter s{position:absolute;top:-3px;width:2px;height:22px;background:#f9a825;text-decoration:none}
      .legend{display:flex;gap:16px;font-size:12px;color:var(--secondary-text-color);margin-bottom:6px} .legend u,.legend s{display:inline-block;width:10px;height:3px;vertical-align:middle;text-decoration:none}
      .legend u{background:#c62828}.legend s{background:#f9a825}
      .badge{font-size:11px;border-radius:10px;padding:2px 8px;color:#fff;margin-left:6px} .badge.ok{background:#2e7d32}.badge.bad{background:#c62828}
      .chart{width:100%;height:auto} .chart text{font-size:11px;fill:var(--secondary-text-color)} .chart .grid{stroke:var(--divider-color,#ddd);stroke-width:.5} .chart .zero{stroke:var(--secondary-text-color);stroke-width:.8;stroke-dasharray:3 3}
      .note{font-size:13px;color:var(--secondary-text-color);margin:2px 0 0}
    </style>`;
    if (this._error && !this._status) { root.innerHTML = css + `<div class="wrap"><h1>Energy Advisor</h1><div class="card"><div class="sub">${esc(this._error)}</div></div></div>`; return; }
    if (!this._status) { root.innerHTML = css + `<div class="wrap"><h1>Energy Advisor</h1><div class="sub">Loading...</div></div>`; return; }
    const s = this._status, d = s.data || {}, raw = d.raw || {}, t = s.typed || {};
    const hist = this._hist;
    root.innerHTML = css + `<div class="wrap"><h1>Energy Advisor</h1>
      <div class="note">Information only. It reads your tariff, solar and battery and publishes what it finds as sensors. Other devices decide what to do with it. Updates about every ten seconds.</div>
      <div class="grid2">${this._hero(d, t)}${this._supply(d, raw, t)}${this._battery(d, raw, t)}${this._prices(d, t)}
      ${this._chart("Price of the next unit", "How the effective price moved. It drops when solar or the battery covers the load, or in the cheap window.", hist ? hist.price : [], hist, "#1565c0", false, "p/kWh")}
      ${this._chart("Headroom for optional loads", "Cheap power left after the house. Above zero, a device that draws less than this runs on cheap power.", hist ? hist.head : [], hist, "#2e7d32", true, "W")}
      ${this._sources(s.sources, t)}</div></div>`;
  }
}
customElements.define("energy-advisor-panel", EnergyAdvisorPanel);
