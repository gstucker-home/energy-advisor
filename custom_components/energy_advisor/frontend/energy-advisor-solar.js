/* Solar and storage tab. Manufacturer neutral: it only uses the power sensors chosen in Settings, and the kWh counters chosen in Settings or,
   when none are chosen, the ones the Home Assistant Energy dashboard already uses. Information only. */
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const W = (v) => (num(v) === null ? "n/a" : Math.abs(num(v)) >= 1000 ? (num(v) / 1000).toFixed(2) + " kW" : Math.round(num(v)) + " W");
const K = (v) => (num(v) === null ? "n/a" : num(v).toFixed(num(v) < 10 ? 2 : 1) + " kWh");
const ROLES = ["solar", "import", "export", "charge", "discharge"];

/* Where the energy went. Export is taken from solar first, then the battery. Solar then serves the home, then fills the battery. The battery serves the
   home with what it did not export, and grid import covers whatever is left. It is an estimate: meters report totals, not who used which unit. */
export function flows(t) {
  const S = Math.max(0, t.solar || 0), I = Math.max(0, t.import || 0), X = Math.max(0, t.export || 0), C = Math.max(0, t.charge || 0), D = Math.max(0, t.discharge || 0);
  const H = Math.max(0, S + I + D - X - C);
  const sExp = Math.min(S, X), dExp = Math.min(D, X - sExp);
  const sLeft = S - sExp, sHome = Math.min(sLeft, H), sChg = Math.min(sLeft - sHome, C);
  const dHome = Math.min(D - dExp, H - sHome);
  return { home: H, list: [["solar", "home", sHome], ["solar", "charge", sChg], ["solar", "export", sExp], ["import", "home", Math.max(0, H - sHome - dHome)], ["import", "charge", Math.max(0, C - sChg)], ["discharge", "home", dHome], ["discharge", "export", dExp]] };
}

export const solarMethods = {
  /* ---------- data ---------- */
  async _loadSolar(now = Date.now(), force = false) {
    if (this._solBusy || (!force && this._sol && now - this._solAt < 10000)) return;
    this._solBusy = true; this._solAt = now;
    try { this._sol = await this._hass.callWS({ type: "energy_advisor/solar" }); this._solErr = null; }
    catch (e) { this._solErr = (e && e.message) || "Could not read the solar data."; }
    this._solBusy = false;
    if (this._sol && (!this._solStats || this._solStatsKey !== this._solKey() || force === "all")) await this._loadSolarStats();
    if (this._sol && (!this._solGraph || this._solGraphKey !== this._solGraphDay())) await this._loadSolarGraph();
    if (this._tab === "solar") this._solarRender();
  },

  _solRange() {
    const r = this._solRng || "day", d = new Date((this._solDate || ymd(new Date())) + "T12:00:00");
    if (r === "day") return [ymd(d), ymd(d), "day"];
    if (r === "month") return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)), "day"];
    if (r === "year") return [d.getFullYear() + "-01-01", d.getFullYear() + "-12-31", "month"];
    if (r === "all") return ["2015-01-01", ymd(new Date()), "month"];
    return [this._solFrom || ymd(new Date()), this._solTo || ymd(new Date()), "day"];
  },
  _solKey() { return (this._solRng || "day") + this._solRange().join("|"); },
  _solGraphDay() { return this._solGDate || ymd(new Date()); },

  async _loadSolarStats() {
    const s = this._sol, key = this._solKey(), [from, to, period] = this._solRange();
    const ids = [...new Set(ROLES.flatMap((r) => s.counters[r] || []))];
    this._solStatsKey = key; this._solStats = { totals: {}, missing: ids.length === 0 };
    if (!ids.length) return;
    try {
      const end = new Date(to + "T00:00:00"); end.setDate(end.getDate() + 1);
      // Hourly readings of each counter, and the rise between them is added up. A drop means the counter was reset (a "daily" sensor at midnight), so the new reading is the rise.
      const base = new Date(from + "T00:00:00"); base.setHours(base.getHours() - 2);
      const r = await this._hass.callWS({ type: "recorder/statistics_during_period", start_time: base.toISOString(), end_time: end.toISOString(), statistic_ids: ids, period: "hour", types: ["state"] });
      const t0 = new Date(from + "T00:00:00").getTime();
      const sum = (list) => { let prev = null, tot = 0; for (const x of (list || []).slice().sort((a, b) => a.start - b.start)) { const v = num(x.state); if (v === null) continue; if (prev !== null && x.start >= t0) tot += v >= prev ? v - prev : v; prev = v; } return tot; };
      for (const role of ROLES) if ((s.counters[role] || []).length) this._solStats.totals[role] = s.counters[role].reduce((a, id) => a + sum(r[id]), 0);
    } catch (e) { this._solStats.error = (e && e.message) || "Could not read the energy totals."; }
  },

  /* The day's power: every sensor in 5-minute steps. Home excludes battery charging, so grid = home - solar - battery (battery positive = discharging). */
  async _loadSolarGraph() {
    const s = this._sol, day = this._solGraphDay(), p = s.power;
    this._solGraphKey = day; this._solGraph = { pts: [] };
    const ids = [p.solar, p.house, p.battery, p.soc].filter(Boolean);
    if (!ids.length) return;
    const start = new Date(day + "T00:00:00"), end = new Date(start); end.setDate(end.getDate() + 1);
    try {
      const r = await this._hass.callWS({ type: "history/history_during_period", start_time: start.toISOString(), end_time: new Date(Math.min(end, Date.now())).toISOString(), entity_ids: ids, include_start_time_state: true, significant_changes_only: false, minimal_response: true, no_attributes: false });
      const st = this._hass.states;
      const unitW = (id) => { const u = (st[id] && st[id].attributes.unit_of_measurement) || "W"; return /^kW$/i.test(u) ? 1000 : 1; };
      const STEP = 300000, n = 288, cols = {};
      for (const [k, id] of Object.entries({ solar: p.solar, house: p.house, battery: p.battery, soc: p.soc })) {
        if (!id) continue;
        const f = k === "soc" ? 1 : unitW(id), arr = new Array(n).fill(null); let last = null, i = 0;
        const list = (r[id] || []).map((x) => ({ t: (x.lu || x.lc || 0) * 1000, v: num(x.s) })).filter((x) => x.v !== null).sort((a, b) => a.t - b.t);
        for (let b = 0; b < n; b++) { const t = start.getTime() + b * STEP; while (i < list.length && list[i].t <= t + STEP - 1) { last = list[i].v; i++; } if (t <= Date.now()) arr[b] = last === null ? null : last * f; }
        cols[k] = arr;
      }
      const inv = p.battery_inverted ? -1 : 1, pts = [];
      for (let b = 0; b < n; b++) {
        const t = start.getTime() + b * STEP; if (t > Date.now()) break;
        const solar = cols.solar ? cols.solar[b] : null, home = cols.house ? cols.house[b] : null, bat = cols.battery && cols.battery[b] !== null ? cols.battery[b] * inv : null;
        let grid = null; if (home !== null) grid = home - (solar || 0) - (bat || 0);
        pts.push({ t, solar, home, bat, soc: cols.soc ? cols.soc[b] : null, imp: grid === null ? null : Math.max(0, grid), exp: grid === null ? null : Math.max(0, -grid) });
      }
      this._solGraph = { pts };
    } catch (e) { this._solGraph = { pts: [], error: (e && e.message) || "Could not read the power history." }; }
  },

  /* ---------- drawing ---------- */
  _house(live) {
    const solar = num(live.solar_w), bat = num(live.battery_w), home = num(live.house_w), soc = num(live.soc), gridM = num(live.grid_w);
    const net = home === null ? null : home - (solar || 0) - (bat || 0);        // + importing, - exporting
    const grid = gridM !== null ? Math.abs(gridM) : net === null ? null : Math.abs(net);
    const gridDir = net === null || Math.abs(net) < 15 ? "" : net > 0 ? "Importing" : "Exporting";
    const batDir = bat === null || Math.abs(bat) < 15 ? "Idle" : bat > 0 ? "Discharging" : "Charging";
    const batCol = batDir === "Charging" ? "#2e7d32" : batDir === "Discharging" ? "#f9a825" : "#90a4ae";
    const on = (w) => (num(w) !== null && Math.abs(num(w)) >= 15 ? "flow" : "");
    const fill = soc === null ? 0 : Math.max(0, Math.min(100, soc)) / 100;

    /* A small 3D house drawn with an isometric projection: x runs to the right, y towards the viewer (down-left), z up. Every face is a flat polygon, lit from the upper left. */
    const P = (x, y, z) => [x * 0.93 - y * 0.42, x * 0.2 + y * 0.3 - z];
    const shapes = [];
    const add = (pts, fill, extra = "") => shapes.push({ pts, fill, extra });
    const WL = "url(#hw-l)", WR = "url(#hw-r)", ROOF = "url(#hw-roof)", GLOW = "url(#hw-glow)";
    const slope = (x, u) => [x, 98 - 53 * u, 94 + 63 * u];                       // a point on the solar roof: u = 0 at the eave, 1 at the ridge
    // left wing (tall glowing windows)
    add([[-50, 90, 0], [60, 90, 0], [60, 90, 78], [-50, 90, 78]], WL);
    add([[-38, 90, 12], [-6, 90, 12], [-6, 90, 66], [-38, 90, 66]], GLOW, 'stroke="#fff" stroke-width="1.5"');
    add([[8, 90, 12], [44, 90, 12], [44, 90, 66], [8, 90, 66]], GLOW, 'stroke="#fff" stroke-width="1.5"');
    add([[-50, 90, 78], [60, 90, 78], [60, 20, 78], [-50, 20, 78]], "#cfd3dc");
    add([[-58, 98, 74], [68, 98, 74], [68, 98, 84], [-58, 98, 84]], "#20232a");
    add([[-58, 98, 84], [68, 98, 84], [68, 14, 84], [-58, 14, 84]], "#3b404c");
    // main house: gable end, front wall, roof
    add([[200, 0, 0], [200, 90, 0], [200, 90, 100], [200, 45, 155], [200, 0, 100]], WR);
    add([[60, 90, 0], [200, 90, 0], [200, 90, 100], [60, 90, 100]], WL);
    add([[200, 30, 60], [200, 60, 60], [200, 60, 104], [200, 30, 104]], "#8d6a4a");
    add([[200, 34, 64], [200, 56, 64], [200, 56, 100], [200, 34, 100]], GLOW);
    add([[200, 45, 64], [200, 45, 100]], "none", 'stroke="#8d6a4a" stroke-width="2"');
    add([[52, 98, 94], [210, 98, 94], [210, 45, 158], [52, 45, 158]], ROOF);
    add([[52, 98, 94], [210, 98, 94], [210, 98, 88], [52, 98, 88]], "#1b1d23");
    const cols = 4, rows = 2, x0 = 74, x1 = 190, u0 = 0.16, u1 = 0.9, gap = 2.5;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const xa = x0 + (x1 - x0) * c / cols + gap, xb = x0 + (x1 - x0) * (c + 1) / cols - gap, ua = u0 + (u1 - u0) * r / rows + 0.02, ub = u0 + (u1 - u0) * (r + 1) / rows - 0.02;
      add([slope(xa, ua), slope(xb, ua), slope(xb, ub), slope(xa, ub)], "url(#hw-pv)", 'stroke="#a9c4e6" stroke-width="0.8"');
      add([slope((xa + xb) / 2, ua), slope((xa + xb) / 2, ub)], "none", 'stroke="#6f93c4" stroke-width="0.5"');
    }
    // garage wing
    add([[110, 175, 0], [340, 175, 0], [340, 175, 52], [110, 175, 52]], WL);
    add([[140, 175, 0], [305, 175, 0], [305, 175, 44], [140, 175, 44]], "url(#hw-in)");
    add([[340, 90, 0], [340, 175, 0], [340, 175, 52], [340, 90, 52]], WR);
    add([[340, 110, 14], [340, 138, 14], [340, 138, 46], [340, 110, 46]], "#8d6a4a");
    add([[340, 113, 17], [340, 135, 17], [340, 135, 43], [340, 113, 43]], GLOW);
    add([[340, 150, 28], [340, 164, 28], [340, 164, 42], [340, 150, 42]], "#9aa3b2", 'stroke="#6b7482" stroke-width="1"');
    const car = [[176, 5], [180, 15], [200, 20], [212, 33], [238, 33], [252, 21], [264, 15], [266, 5]].map(([x, z]) => [x, 172, z]);
    add(car, "#f7f7fa", 'stroke="#d5d8df" stroke-width="1"');
    add([[214, 172, 22], [225, 172, 31], [238, 172, 31], [246, 172, 22]], "#8fa3c0");
    add([[102, 183, 58], [348, 183, 58], [348, 92, 76], [102, 92, 76]], ROOF);
    add([[102, 183, 58], [348, 183, 58], [348, 183, 52], [102, 183, 52]], "#1b1d23");
    // battery on the garage wall: its level shows the charge
    const bz0 = 8, bz1 = 52, bx0 = 312, bx1 = 332;
    add([[bx0, 175, bz0], [bx1, 175, bz0], [bx1, 175, bz1], [bx0, 175, bz1]], "#ffffff", 'stroke="#78909c" stroke-width="1.5"');
    const lv = bz0 + 3 + (bz1 - bz0 - 6) * fill;
    add([[bx0 + 3, 175, bz0 + 3], [bx1 - 3, 175, bz0 + 3], [bx1 - 3, 175, lv], [bx0 + 3, 175, lv]], batCol);
    // pole and cable to the grid
    const pole = [[372, 190, 0], [372, 190, 130]], arm = [[372, 172, 118], [372, 208, 118]];
    const allPts = shapes.flatMap((sh) => sh.pts).concat(pole, arm);
    const proj = allPts.map((q) => P(...q)), minx = Math.min(...proj.map((q) => q[0])), maxx = Math.max(...proj.map((q) => q[0])), miny = Math.min(...proj.map((q) => q[1])), maxy = Math.max(...proj.map((q) => q[1]));
    const sc = Math.min(600 / (maxx - minx), 290 / (maxy - miny)), ox = 50, oy = 24;
    const T = (q) => { const [a, b] = P(...q); return [(ox + (a - minx) * sc).toFixed(1), (oy + (b - miny) * sc).toFixed(1)]; };
    const poly = (sh) => sh.pts.length === 2 ? `<line x1="${T(sh.pts[0])[0]}" y1="${T(sh.pts[0])[1]}" x2="${T(sh.pts[1])[0]}" y2="${T(sh.pts[1])[1]}" ${sh.extra} />` : `<polygon points="${sh.pts.map((q) => T(q).join(",")).join(" ")}" fill="${sh.fill}" ${sh.extra} stroke-linejoin="round"/>`;
    const A = (q) => T(q).map(Number);
    const aSolar = A(slope(132, 0.55)), aBat = A([322, 175, 30]), aHome = A([200, 45, 40]), aGrid = A([372, 190, 130]);
    const shadow = A([200, 120, 0]);
    const lab = (y, name, colour, big, small, chip) => `<text x="740" y="${y}" class="hl-n"><tspan fill="${colour}">●</tspan> ${esc(name)}</text>${chip ? `<text x="${740 + 16 + name.length * 9}" y="${y}" class="hl-chip" fill="${chip[1]}">${esc(chip[0])}</text>` : ""}
      <text x="740" y="${y + 28}" class="hl-v">${esc(big)}<tspan class="hl-s"> ${esc(small || "")}</tspan></text>`;
    const ln = (pt, y, col, w) => `<path d="M${pt[0]} ${pt[1]} L730 ${y - 6}" class="ln ${on(w)}" stroke="${col}"/><circle cx="${pt[0]}" cy="${pt[1]}" r="4" fill="${col}"/>`;
    return `<svg class="house" viewBox="0 0 1000 340" role="img" aria-label="Solar, battery, home and grid power now">
      <defs>
        <linearGradient id="hw-l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbfbfd"/><stop offset="1" stop-color="#dfe2ea"/></linearGradient>
        <linearGradient id="hw-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9dde6"/><stop offset="1" stop-color="#b9bfcc"/></linearGradient>
        <linearGradient id="hw-roof" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a5060"/><stop offset="1" stop-color="#23262e"/></linearGradient>
        <linearGradient id="hw-pv" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2d5a94"/><stop offset="1" stop-color="#0f2543"/></linearGradient>
        <linearGradient id="hw-glow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff8e1"/><stop offset="1" stop-color="#ffe6a8"/></linearGradient>
        <linearGradient id="hw-in" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8e8f95"/><stop offset="0.35" stop-color="#f3eadb"/><stop offset="1" stop-color="#fffaf0"/></linearGradient>
        <filter id="hw-blur" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>
      </defs>
      <ellipse cx="${shadow[0]}" cy="${shadow[1] + 6}" rx="${(270 * sc / 2.2).toFixed(0)}" ry="${(30 * sc / 2).toFixed(0)}" fill="rgba(0,0,0,.28)" filter="url(#hw-blur)"/>
      ${shapes.map(poly).join("")}
      <line x1="${T(pole[0])[0]}" y1="${T(pole[0])[1]}" x2="${T(pole[1])[0]}" y2="${T(pole[1])[1]}" stroke="#78909c" stroke-width="3.5"/>
      <line x1="${T(arm[0])[0]}" y1="${T(arm[0])[1]}" x2="${T(arm[1])[0]}" y2="${T(arm[1])[1]}" stroke="#78909c" stroke-width="3"/>
      ${ln(aSolar, 56, "#f9a825", solar)}${ln(aBat, 140, batCol, bat)}${ln(aHome, 224, "#1e88e5", home)}${ln(aGrid, 308, "#8d6e63", grid)}
      ${lab(56, "Solar generation", "#f9a825", W(solar))}
      ${lab(140, "Battery", batCol, W(bat === null ? null : Math.abs(bat)), soc === null ? "" : "· " + soc.toFixed(1) + " %", [batDir, batCol])}
      ${lab(224, "Home usage", "#1e88e5", W(home))}
      ${lab(308, "Grid usage", "#8d6e63", W(grid), gridDir)}
    </svg>`;
  },

  /* Energy distribution, in the style of Home Assistant's Energy page: solar on top, grid left, home right, battery at the bottom. */
  _distribution(t, soc) {
    const f = flows(t), get = (a, b) => (f.list.find((x) => x[0] === a && x[1] === b) || [0, 0, 0])[2];
    const C = { S: [310, 86], G: [105, 206], H: [515, 206], B: [310, 316] }, R = 50;
    const max = Math.max(0.01, ...f.list.map((x) => x[2])), width = (v) => Math.max(2, Math.min(10, (v / max) * 10));
    const col = { solar: "#f5a623", grid: "#4a8cc9", export: "#a98bd9", batt: "#26a69a", chg: "#ec6b98" };
    const line = (d, v, c) => (v > 0.005 ? `<path d="${d}" fill="none" stroke="${c}" stroke-width="${width(v).toFixed(1)}" stroke-linecap="round" opacity=".85"/>` : "");
    const lines =
      line("M310 86 C420 86 515 110 515 206", get("solar", "home"), col.solar) +
      line("M310 86 C200 86 105 110 105 206", get("solar", "export"), col.export) +
      line("M310 86 L310 316", get("solar", "charge"), col.chg) +
      line("M105 206 L515 206", get("import", "home"), col.grid) +
      line("M105 206 C105 316 200 316 310 316", get("import", "charge"), col.grid) +
      line("M310 316 C420 316 515 300 515 206", get("discharge", "home"), col.batt) +
      line("M310 316 C360 340 60 340 105 206", get("discharge", "export"), col.export);
    const circ = 2 * Math.PI * 44, shares = [[get("solar", "home"), col.solar], [get("import", "home"), col.grid], [get("discharge", "home"), col.batt]], tot = shares.reduce((a, x) => a + x[1] * 0 + x[0], 0) || 1;
    let off = 0;
    const ring = (c, strokeCol, frac, extra = "") => `<circle cx="${c[0]}" cy="${c[1]}" r="44" fill="none" stroke="${strokeCol}" stroke-width="6" stroke-dasharray="${(circ * frac).toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-circ * off).toFixed(1)}" transform="rotate(-90 ${c[0]} ${c[1]})" ${extra}/>`;
    const homeRing = shares.map(([v, c]) => { const fr = v / tot, out = v > 0.005 ? ring(C.H, c, fr) : ""; off += fr; return out; }).join("");
    const node = (c, stroke, inner) => `<circle cx="${c[0]}" cy="${c[1]}" r="${R}" fill="var(--card-background-color,#fff)" stroke="${stroke}" stroke-width="3"/>${inner}`;
    const txt = (c, dy, str, colr, size = 14, wgt = 600) => `<text x="${c[0]}" y="${c[1] + dy}" text-anchor="middle" font-size="${size}" font-weight="${wgt}" fill="${colr}">${str}</text>`;
    const solarN = node(C.S, col.solar, txt(C.S, 6, K(t.solar).replace(" kWh", ""), "var(--primary-text-color)", 17) + txt(C.S, 22, "kWh", "var(--secondary-text-color)", 11, 400));
    const gridN = node(C.G, col.grid, txt(C.G, -4, "← " + K(t.import), col.grid, 13) + txt(C.G, 16, "→ " + K(t.export), col.export, 13));
    const homeN = node(C.H, "transparent", `<circle cx="${C.H[0]}" cy="${C.H[1]}" r="44" fill="none" stroke="var(--divider-color,#ddd)" stroke-width="6"/>${homeRing}` + txt(C.H, 6, K(f.home).replace(" kWh", ""), "var(--primary-text-color)", 17) + txt(C.H, 22, "kWh", "var(--secondary-text-color)", 11, 400));
    const battN = node(C.B, col.batt, txt(C.B, -9, soc === null ? "" : Math.round(soc) + "%", "var(--primary-text-color)", 16) + txt(C.B, 7, "↓ " + K(t.charge), col.chg, 12) + txt(C.B, 23, "↑ " + K(t.discharge), col.batt, 12));
    const lab = (c, dy, name) => `<text x="${c[0]}" y="${c[1] + dy}" text-anchor="middle" font-size="14" fill="var(--secondary-text-color)">${name}</text>`;
    return `<svg class="chart" viewBox="0 0 620 400" role="img" style="max-width:640px;margin:0 auto;display:block">${lines}${solarN}${gridN}${homeN}${battN}${lab(C.S, -62, "Solar")}${lab(C.G, 72, "Grid")}${lab(C.H, 72, "Home")}${lab(C.B, 72, "Battery")}</svg>`;
  },

  _powerChart(big = false) {
    const g = this._solGraph || { pts: [] }, pts = g.pts || [];
    if (g.error) return `<div class="sub">${esc(g.error)}</div>`;
    if (!pts.length) return `<div class="sub">No power history for this day.</div>`;
    const Wd = 860, H = big ? 430 : 260, sfx = big ? "B" : "", L = 46, R = 40, T = 10, B = 26, n = 288, has = (k) => pts.some((p) => p[k] !== null && p[k] !== undefined);
    const maxW = Math.max(500, ...pts.map((p) => Math.max(p.solar || 0, p.home || 0, Math.abs(p.bat || 0), p.imp || 0, p.exp || 0)));
    const top = (() => { const e = Math.pow(10, Math.floor(Math.log10(maxW))), f = maxW / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; })();
    const x = (i) => L + (Wd - L - R) * (i / (n - 1)), y = (v) => T + (H - T - B) * (1 - v / top), ys = (v) => T + (H - T - B) * (1 - v / 100);
    const t0 = pts[0].t, idx = (p) => Math.round((p.t - t0) / 300000);
    const line = (k, col, f = (v) => v, fill) => { const seg = pts.filter((p) => p[k] !== null && p[k] !== undefined); if (!seg.length) return "";
      const d = seg.map((p, j) => `${j ? "L" : "M"}${x(idx(p)).toFixed(1)} ${y(f(p[k])).toFixed(1)}`).join(" ");
      return (fill ? `<path d="${d} L${x(idx(seg[seg.length - 1])).toFixed(1)} ${y(0)} L${x(idx(seg[0])).toFixed(1)} ${y(0)} Z" fill="${col}" fill-opacity=".12"/>` : "") + `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.6"/>`; };
    let grid = "";
    for (const f of [0, 0.25, 0.5, 0.75, 1]) grid += `<line class="grid" x1="${L}" x2="${Wd - R}" y1="${y(top * f)}" y2="${y(top * f)}"/><text x="${L - 6}" y="${y(top * f) + 4}" text-anchor="end">${Math.round(top * f).toLocaleString()}</text>`;
    for (const h of [0, 4, 8, 12, 16, 20]) grid += `<text x="${x(h * 12)}" y="${H - 8}" text-anchor="middle">${pad(h)}:00</text>`;
    const soc = has("soc") ? line("soc", "#43a047", (v) => v / 100 * top) : "";
    const axisR = has("soc") ? [0, 50, 100].map((v) => `<text x="${Wd - R + 6}" y="${y(top * v / 100) + 4}">${v}%</text>`).join("") : "";
    return `<div class="gwrap"${big ? "" : ' data-act="solbig" style="cursor:zoom-in" title="Click to enlarge"'}><svg class="chart" id="pgraph${sfx}" viewBox="0 0 ${Wd} ${H}" data-l="${L}" data-r="${R}" role="img">${grid}${axisR}${soc}${line("solar", "#f9a825", undefined, true)}${line("home", "#1e88e5")}${line("imp", "#8d6e63")}${line("exp", "#ef6c00")}${has("bat") ? line("bat", "#2e7d32", (v) => Math.abs(v)) : ""}
      <line id="pcur${sfx}" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--secondary-text-color)" stroke-width="1" style="display:none"/></svg><div id="ptip${sfx}" class="ptip" style="display:none"></div></div>
      <div class="legend" style="margin-top:6px"><span><i style="background:#f9a825"></i>Solar</span><span><i style="background:#1e88e5"></i>Home</span><span><i style="background:#8d6e63"></i>Import</span><span><i style="background:#ef6c00"></i>Export</span>${has("bat") ? `<span><i style="background:#2e7d32"></i>Battery power</span>` : ""}${has("soc") ? `<span><i style="background:#43a047"></i>Battery charge (right axis)</span>` : ""}</div>`;
  },

  _bindSolarGraph() { for (const sfx of ["", "B"]) this._bindOneGraph(sfx); },

  _bindOneGraph(sfx) {
    const svg = this.shadowRoot.getElementById("pgraph" + sfx), tip = this.shadowRoot.getElementById("ptip" + sfx), cur = this.shadowRoot.getElementById("pcur" + sfx);
    if (!svg || !tip) return;
    const pts = (this._solGraph || {}).pts || [], t0 = pts.length ? pts[0].t : 0, L = +svg.dataset.l, R = +svg.dataset.r, Wd = 860;
    const move = (ev) => {
      const b = svg.getBoundingClientRect(), px = ((ev.clientX - b.left) / b.width) * Wd, i = Math.round(((px - L) / (Wd - L - R)) * 287), p = pts.find((q) => Math.round((q.t - t0) / 300000) === i);
      if (!p) { tip.style.display = "none"; cur.style.display = "none"; return; }
      const xx = L + (Wd - L - R) * (i / 287); cur.setAttribute("x1", xx); cur.setAttribute("x2", xx); cur.style.display = "";
      const d = new Date(p.t), row = (c, n, v) => (v === null || v === undefined ? "" : `<div><i style="background:${c}"></i>${n}<b>${v}</b></div>`);
      tip.innerHTML = `<div class="sub" style="margin:0 0 3px">${pad(d.getHours())}:${pad(d.getMinutes())}</div>` + row("#f9a825", "Solar", W(p.solar)) + row("#8d6e63", "Import", p.imp === null ? null : W(p.imp)) + row("#ef6c00", "Export", p.exp === null ? null : W(p.exp))
        + row("#1e88e5", "Home", W(p.home)) + (p.bat === null ? "" : row("#2e7d32", p.bat > 0 ? "Battery discharge" : "Battery charge", W(Math.abs(p.bat)))) + (p.soc === null ? "" : row("#43a047", "Charge level", p.soc.toFixed(1) + " %"));
      tip.style.display = ""; const w = tip.offsetWidth, left = (ev.clientX - b.left) + 14 + w > b.width ? (ev.clientX - b.left) - w - 14 : (ev.clientX - b.left) + 14; tip.style.left = left + "px"; tip.style.top = "8px";
    };
    svg.addEventListener("mousemove", move); svg.addEventListener("mouseleave", () => { tip.style.display = "none"; cur.style.display = "none"; });
  },

  /* ---------- the tab ---------- */
  _hasSolar() { const o = (this._status && this._status.options) || {}; return !!(o.solar_power_sensor || o.battery_soc || o.battery_power_sensor || o.house_power_sensor); },

  _solarTab() {
    const s = this._sol;
    if (this._solErr && !s) return `<div class="card" style="margin-top:14px"><div class="sub">${esc(this._solErr)}</div></div>`;
    if (!s) return `<div class="sub" style="margin-top:14px">Loading...</div>`;
    const rng = this._solRng || "day", [from, to] = this._solRange();
    const pill = (m, t) => `<button class="bt ${rng === m ? "on" : ""}" data-act="solrange" data-m="${m}">${t}</button>`;
    const label = rng === "day" ? new Date(from + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" })
      : rng === "month" ? new Date(from + "T12:00:00").toLocaleDateString([], { month: "long", year: "numeric" }) : rng === "year" ? from.slice(0, 4) : rng === "all" ? "Since install" : "";
    const nav = rng === "custom" ? `<label class="sub" style="margin:0">From <input type="date" data-act="solfrom" value="${esc(from)}"></label> <label class="sub" style="margin:0">To <input type="date" data-act="solto" value="${esc(to)}"></label>`
      : rng === "all" ? "" : `<button class="bt" data-act="solstep" data-n="-1">‹</button><b style="min-width:150px;text-align:center">${esc(label)}</b><button class="bt" data-act="solstep" data-n="1">›</button>`;
    const st = this._solStats || { totals: {} }, have = {};
    for (const r of ROLES) have[r] = (s.counters[r] || []).length > 0;
    const src = Object.entries(s.counter_source || {}).map(([r, w]) => `${r}: ${w}`).join(", ");
    const balance = st.missing ? `<div class="sub">No energy totals are set. Choose the kWh counters in Settings, or set up the Home Assistant Energy dashboard and they are used automatically.</div><div class="actions"><button class="bt on" data-act="tab" data-tab="settings">Choose in Settings</button></div>`
      : st.error ? `<div class="sub">${esc(st.error)}</div>` : this._distribution(st.totals, num(s.live.soc)) + `<div class="sub">← taken from the grid, → sent to the grid, ↓ into the battery, ↑ out of the battery. The ring round Home shows where its energy came from. How each source was shared between destinations is estimated.${src ? ` Totals from: ${esc(src)}.` : ""}</div>`;
    const gd = this._solGraphDay(), gLabel = new Date(gd + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    return `<div class="stack" style="margin-top:14px">
      <div class="card"><div class="hdr"><h2>Now</h2><button class="bt" data-act="tab" data-tab="settings">Change sensors</button></div><div class="househost">${this._house(s.live)}</div>${this._capLine(s.live)}</div>
      <div class="card"><div class="hdr"><h2>Energy distribution</h2><span class="actions" style="margin:0">${pill("day", "Day")}${pill("month", "Month")}${pill("year", "Year")}${pill("all", "Since install")}${pill("custom", "Custom")}</span></div>
        <div class="actions" style="margin:6px 0 10px;justify-content:center">${nav}</div>${balance}</div>
      <div class="card"><div class="hdr"><h2>Power</h2><span class="actions" style="margin:0"><button class="bt" data-act="solbig">Enlarge</button><button class="bt" data-act="solgstep" data-n="-1">‹</button><b style="min-width:150px;text-align:center">${esc(gLabel)}</b><button class="bt" data-act="solgstep" data-n="1">›</button><button class="bt" data-act="solgtoday">Today</button></span></div>${this._powerChart()}<div class="sub">Click the graph to make it bigger.</div></div></div>${this._solBig ? `<div class="overlay" data-act="close"><div class="card pop" style="max-width:1100px"><div class="hdr"><h2>Power, ${esc(gLabel)}</h2><span class="actions" style="margin:0"><button class="bt" data-act="solgstep" data-n="-1">‹</button><button class="bt" data-act="solgstep" data-n="1">›</button><button class="bt" data-act="solgtoday">Today</button><button class="bt" data-act="close">Close</button></span></div>${this._powerChart(true)}</div></div>` : ""}`;
  },

  _capLine(l) {
    const bits = [];
    if (num(l.capacity_kwh) !== null) bits.push(`Battery capacity <b>${num(l.capacity_kwh).toFixed(2)} kWh</b>`);
    if (num(l.reserve_pct) !== null && l.battery) bits.push(`Reserve <b>${num(l.reserve_pct)}%</b>`);
    if (num(l.capacity_kwh) !== null && num(l.soc) !== null) bits.push(`Stored <b>${(l.capacity_kwh * l.soc / 100).toFixed(2)} kWh</b>`);
    return bits.length ? `<div class="sub" style="margin-top:6px">${bits.join(" · ")}</div>` : "";
  },

  _solarRender() {
    if (this._tab !== "solar") return;
    const host = this.shadowRoot.querySelector(".househost");
    if (host && this._solDrawn && this._solKey() === this._solDrawnKey && this._solGraphKey === this._solDrawnGraph && this._solStats === this._solDrawnStats) { host.innerHTML = this._house(this._sol.live); return; }   // only the live picture changed
    this._render(true);
  },

  _solarAfterRender() {
    this._solDrawn = true; this._solDrawnKey = this._solKey(); this._solDrawnGraph = this._solGraphKey; this._solDrawnStats = this._solStats;
    this._bindSolarGraph();
  },

  _solarAction(act, el) {
    const day = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
    if (act === "solbig") { this._solBig = true; this._render(true); return true; }
    if (act === "solrange") { this._solRng = el.dataset.m; this._solStats = null; this._loadSolar(Date.now(), true); return true; }
    if (act === "solstep") {
      const n = Number(el.dataset.n), d = new Date((this._solDate || ymd(new Date())) + "T12:00:00"), r = this._solRng || "day";
      if (r === "day") d.setDate(d.getDate() + n); else if (r === "month") d.setMonth(d.getMonth() + n); else if (r === "year") d.setFullYear(d.getFullYear() + n);
      this._solDate = ymd(d); this._solStats = null; this._loadSolar(Date.now(), true); return true;
    }
    if (act === "solgstep") { this._solGDate = day(this._solGraphDay(), Number(el.dataset.n)); this._solGraph = null; this._loadSolar(Date.now(), true); return true; }
    if (act === "solgtoday") { this._solGDate = null; this._solGraph = null; this._loadSolar(Date.now(), true); return true; }
    return false;
  },

  _solarInput(el) {
    const a = el.dataset && el.dataset.act;
    if (a !== "solfrom" && a !== "solto") return false;
    this[a === "solfrom" ? "_solFrom" : "_solTo"] = el.value;
    if (this._solFrom && this._solTo && this._solFrom > this._solTo) { const t = this._solFrom; this._solFrom = this._solTo; this._solTo = t; }
    this._solStats = null; this._loadSolar(Date.now(), true); return true;
  },
};
