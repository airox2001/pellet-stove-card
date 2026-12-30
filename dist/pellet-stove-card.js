/* Pellet Stove Card — futuristic animated pellet stove card for Home Assistant.
 * Reads the stove power from a smart plug and presses the stove's own button
 * through a SwitchBot Bot (press mode), with a green/red dot that confirms the command.
 */
const PSC_VERSION = "1.1.3";
// Escape for any text that goes into innerHTML (defence in depth: name/area use textContent)
const PSC_ESC = v => String(v ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const PSC_T = {
  it: { off: "SPENTA", ign: "ACCENSIONE", run: "ACCESA", clean: "PULIZIA", unk: "NON DISPONIBILE",
    pIgn: "Accens.", pRun: "A regime", pClean: "Pulizia", now: "adesso", power: "potenza stimata",
    since: "accesa da", today: "oggi", week: "settimana", room: "interno", glow: "candeletta",
    of: "di ~{m} min", standby: "standby", cleaning: "fine pulizia", botOk: "SwitchBot ok",
    botSent: "Comando arrivato", botKo: "SwitchBot non raggiungibile", botFail: "Comando non riuscito",
    btnOn: "PREMI · ACCENDI STUFA", btnOff: "PREMI · SPEGNI STUFA", retry: "RIPROVA",
    confirm: "Premo il tasto della stufa?", sure: "Tocca ancora per confermare", out: "Esterno",
    last: "Ultimo comando", lastKo: "Ultimo comando non arrivato", room2: "Interno", nf: "Entità non trovata" },
  en: { off: "OFF", ign: "IGNITION", run: "ON", clean: "CLEANING", unk: "UNAVAILABLE",
    pIgn: "Ignition", pRun: "Running", pClean: "Cleaning", now: "now", power: "estimated power",
    since: "on for", today: "today", week: "this week", room: "indoor", glow: "glow plug",
    of: "of ~{m} min", standby: "standby", cleaning: "final cleaning", botOk: "SwitchBot ok",
    botSent: "Command received", botKo: "SwitchBot unreachable", botFail: "Command failed",
    btnOn: "PRESS · TURN ON", btnOff: "PRESS · TURN OFF", retry: "RETRY",
    confirm: "Press the stove button?", sure: "Tap again to confirm", out: "Outdoor",
    last: "Last command", lastKo: "Last command not received", room2: "Indoor", nf: "Entity not found" },
};

class PelletStoveCard extends HTMLElement {
  static getStubConfig() {
    return { entity: "sensor.stufa_power", switchbot: "switch.bot_stufa" };
  }
  setConfig(c) {
    if (!c.entity) throw new Error("entity (sensore di potenza della stufa) mancante");
    if (!c.switchbot) throw new Error("switchbot (switch del SwitchBot) mancante");
    this.c = Object.assign({ name: "Stufa a pellet", area: "", off_below: 10, ignition_above: 200,
      cleaning_min: 35, cleaning_max: 54, cleaning_spread: 4, ignition_minutes: 14, levels: [55, 64, 73, 85, 99] }, c);
    // ignition_minutes: number of minutes (1-120), default 14; used for the phase logic and the label
    const im = typeof c.ignition_minutes === "string" && c.ignition_minutes.trim() !== "" ? Number(c.ignition_minutes) : c.ignition_minutes;
    this.c.ignition_minutes = typeof im === "number" && Number.isFinite(im) && im >= 1 && im <= 120 ? im : 14;
    this.t = Object.prototype.hasOwnProperty.call(PSC_T, this.c.language) ? PSC_T[this.c.language] : PSC_T.en;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      // Enter/Space held down: ignore auto-repeat so one long press never confirms the double tap
      this.shadowRoot.addEventListener("keydown", e => { if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault(); });
    }
    clearTimeout(this._armT); this._armT = null; this._armed = null;
    this._built = false;
  }
  getCardSize() { return 5; }
  getGridOptions() { return { columns: 12, rows: "auto", min_columns: 6 }; }

  set hass(h) {
    this._h = h;
    if (!this.c.language) {
      const l = ((h.locale && h.locale.language) || h.language || "en").slice(0, 2);
      this.t = Object.prototype.hasOwnProperty.call(PSC_T, l) ? PSC_T[l] : PSC_T.en; this._loc = l === "it" ? "it-IT" : undefined;
    } else this._loc = this.c.language === "it" ? "it-IT" : undefined;
    // memoria degli ultimi 3 minuti di watt, per media e riconoscimento della pulizia
    const s = h.states[this.c.entity], v = s ? parseFloat(s.state) : NaN;
    if (!isNaN(v)) {
      const t = Date.parse(s.last_updated) || Date.now();
      this._buf = (this._buf || []).filter(x => Date.now() - x.t < 180000);
      if (!this._buf.length || this._buf[this._buf.length - 1].t !== t) this._buf.push({ t, v });
    }
    if (!this._built) this._build();
    // a pending confirmation dies as soon as the stove phase or the SwitchBot state changes
    if (this._armed && this._armSnap() !== this._armed.snap) this._disarm();
    this._render();
    const now = Date.now();
    if (!this._lastFetch || now - this._lastFetch > 60000) { this._lastFetch = now; this._fetch(); }
  }

  _n(id) { const s = id && this._h.states[id]; const v = s ? parseFloat(s.state) : NaN; return isNaN(v) ? null : v; }
  _fmt(v, d = 1) { return v == null ? "—" : v.toLocaleString(this._loc, { minimumFractionDigits: d, maximumFractionDigits: d }); }

  async _fetch() {
    const h = this._h, c = this.c;
    try {
      const start = new Date(Date.now() - 12 * 3600e3).toISOString();
      const r = await h.callWS({ type: "history/history_during_period", start_time: start, entity_ids: [c.entity], minimal_response: true, no_attributes: true, significant_changes_only: false });
      const ts = x => typeof x.lu === "number" ? x.lu * 1000 : typeof x.lc === "number" ? x.lc * 1000 : Date.parse(x.last_updated || x.last_changed);
      const rows = (r[c.entity] || []).map(x => ({ t: ts(x), v: parseFloat(x.s ?? x.state) })).filter(x => !isNaN(x.v) && !isNaN(x.t));
      // inizio dell'ultima accensione: ultimo passaggio da sotto soglia a sopra soglia
      let start0 = null;
      for (let i = rows.length - 1; i > 0; i--) {
        if (rows[i].v >= c.off_below && rows[i - 1].v < c.off_below) { start0 = rows[i].t; break; }
      }
      if (start0 == null && rows.length && rows[0].v >= c.off_below) start0 = rows[0].t;
      this._session = start0;
      const recent = rows.filter(x => Date.now() - x.t < 180000);
      const seen = new Set((this._buf || []).map(x => x.t));
      this._buf = [...recent.filter(x => !seen.has(x.t)), ...(this._buf || [])].sort((a, b) => a.t - b.t);
      this._peak = rows.filter(x => start0 && x.t >= start0).reduce((m, x) => Math.max(m, x.v), 0);
    } catch (e) { /* storico non disponibile: si usa solo lo stato attuale */ }
    if (c.energy) {
      for (const [key, period] of [["_today", "day"], ["_week", "week"]]) {
        try {
          const s = await h.callWS({ type: "recorder/statistic_during_period", statistic_id: c.energy, calendar: { period }, types: ["change"] });
          this[key] = s && s.change != null ? s.change : null;
        } catch (e) { this[key] = null; }
      }
    }
    this._render();
  }

  _phase(w) {
    const c = this.c, bot = this._h.states[c.switchbot];
    if (w == null) return "unk";
    if (w < c.off_below) return "off";
    if (w >= c.ignition_above) return "ign";
    // pulizia finale: watt piatti (coclea ferma), senza i picchi ciclici del funzionamento
    const win = (this._buf || []).filter(x => Date.now() - x.t < 70000);
    const span = win.length ? Date.now() - win[0].t : 0;
    const lastSample = (this._buf || []).filter(x => x.t <= Date.now() - 45000).pop();
    const vals = [...win, ...(lastSample ? [lastSample] : [])].map(x => x.v);
    const flat = vals.length >= 2 && (span > 45000 || lastSample) && Math.max(...vals) - Math.min(...vals) <= c.cleaning_spread
      && vals.every(x => x >= c.cleaning_min && x <= c.cleaning_max);
    if (this._cleanSince && (w > c.cleaning_max + 4 || w < c.off_below)) this._cleanSince = null;
    if (!this._cleanSince && flat && this._session && Date.now() - this._session > c.ignition_minutes * 60000) this._cleanSince = Date.now();
    if (this._cleanSince && w >= c.cleaning_min && w <= c.cleaning_max + 4) return "clean";
    if (this._session && Date.now() - this._session < c.ignition_minutes * 60000 && this._peak >= c.ignition_above && w < 45) return "ign";
    return "run";
  }

  _build() {
    this.shadowRoot.innerHTML = `<style>
:host{display:block}
ha-card{display:block;border-radius:26px;position:relative;overflow:hidden;padding:4px;background:transparent;border:none;box-shadow:var(--psc-shadow)}
.ring{position:absolute;top:50%;left:50%;width:300%;aspect-ratio:1;transform:translate(-50%,-50%);background:conic-gradient(from 0deg,transparent 0deg,var(--c1) 30deg,#fff 50deg,var(--c1) 70deg,transparent 120deg,transparent 360deg);filter:blur(2px);animation:psc-rot 5s linear infinite}
@keyframes psc-rot{to{transform:translate(-50%,-50%) rotate(360deg)}}
.in{position:relative;border-radius:22px;background:radial-gradient(120% 90% at 20% 100%,var(--glow) 0%,transparent 55%),linear-gradient(160deg,#121634,#0a0c1f 70%);padding:16px 18px;color:#fff;font-family:var(--paper-font-body1_-_font-family,system-ui)}
.top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.sub{font-size:11px;color:#9aa0c8;letter-spacing:.14em;text-transform:uppercase;min-height:13px}
.title{font-size:19px;font-weight:700}
.nf{display:none;padding:18px 4px;font-size:14px;color:#ffb3b3;word-break:break-all}
.in.nfon>:not(.nf){display:none}.in.nfon>.nf{display:block}
.bt{display:flex;align-items:center;gap:7px;font-size:12px;color:#b9bde0;text-align:right}
.dot{flex:none;width:12px;height:12px;border-radius:50%;background:var(--dot);box-shadow:0 0 10px var(--dot)}
.blink{animation:psc-blink .8s ease-in-out infinite}
@keyframes psc-blink{50%{opacity:.3;transform:scale(1.35)}}
.mid{display:grid;grid-template-columns:136px minmax(0,1fr);gap:14px;margin-top:10px;align-items:center}
.stove{position:relative;width:136px;height:160px}
.body{position:absolute;inset:0 8px;border-radius:16px 16px 8px 8px;background:linear-gradient(180deg,#2a2f55,#161a36);border:1px solid #3a4080;box-shadow:inset 0 0 18px rgba(0,0,0,.6)}
.body{transition:border-color .6s,box-shadow .6s}
.stove.on .body{border:2px solid var(--c1);box-shadow:inset 0 0 18px rgba(0,0,0,.6),inset 0 0 8px var(--glow2),0 0 10px var(--c1),0 0 24px var(--glow2);animation:psc-edge 2.6s ease-in-out infinite alternate}
@keyframes psc-edge{from{filter:brightness(.85)}to{filter:brightness(1.25)}}
.lid{position:absolute;left:40px;right:40px;top:11px;height:7px;border-radius:4px;background:#3a4080}
.stove.on .lid{background:var(--c1);box-shadow:0 0 8px var(--c1);opacity:.8}
.fan{position:absolute;top:6px;width:18px;height:18px;border-radius:50%;background:#0c0e24;border:1.5px solid #4b52a0}
.fan.l{left:17px}.fan.r{right:17px}
.stove.on .fan{border-color:var(--c1);box-shadow:0 0 6px var(--glow2)}
.fan svg{width:100%;height:100%;display:block;animation:psc-rot2 var(--fs,1s) linear infinite;animation-play-state:paused}
.stove.on .fan svg{animation-play-state:running}
@keyframes psc-rot2{to{transform:rotate(360deg)}}
.air{position:absolute;top:-4px;width:18px;height:14px;pointer-events:none;opacity:0;transition:opacity .6s}
.air.l{left:17px}.air.r{right:17px}
.stove.on .air{opacity:1}
.air i{position:absolute;bottom:0;width:2px;height:11px;border-radius:2px;background:linear-gradient(transparent,var(--c1));opacity:0;animation:psc-air var(--as,1.2s) ease-out infinite}
.air i:nth-child(1){left:3px}.air i:nth-child(2){left:8px;animation-delay:calc(var(--as,1.2s) * -.33)}.air i:nth-child(3){left:13px;animation-delay:calc(var(--as,1.2s) * -.66)}
.air.l i{--dx:-6px}.air.r i{--dx:6px}
@keyframes psc-air{0%{transform:translate(0,6px) scaleY(.5);opacity:0}30%{opacity:.75}100%{transform:translate(var(--dx),-22px) scaleY(1.3);opacity:0}}
.win{position:absolute;left:25px;right:25px;top:29px;height:84px;border-radius:12px;background:#07081a;border:2px solid #4b52a0;overflow:hidden;box-shadow:inset 0 0 25px var(--glow2)}
.fl{position:absolute;bottom:-6px;border-radius:50% 50% 45% 45%/60% 60% 40% 40%;filter:blur(1px);transform-origin:50% 100%;animation:psc-fl 1.1s ease-in-out infinite alternate}
@keyframes psc-fl{0%{transform:scaleY(.85) skewX(-4deg)}100%{transform:scaleY(1.12) skewX(5deg)}}
.ember{position:absolute;left:50%;bottom:8px;width:10px;height:10px;margin-left:-5px;border-radius:50%;background:#ff3d00;box-shadow:0 0 14px #ff6a00,0 0 30px #ff3d00;animation:psc-blink 1.4s ease-in-out infinite}
.smoke{position:absolute;bottom:0;width:16px;height:16px;border-radius:50%;background:rgba(170,180,220,.25);filter:blur(3px);animation:psc-smoke 2.6s linear infinite}
@keyframes psc-smoke{from{transform:translateY(0) scale(.6);opacity:.8}to{transform:translateY(-80px) scale(1.8);opacity:0}}
.led{position:absolute;left:50%;transform:translateX(-50%);top:128px;display:flex;gap:5px}
.led i{width:19px;height:5px;border-radius:3px;background:#2b3060}
.led i.on{background:var(--c1);box-shadow:0 0 8px var(--c1)}
.state{font-size:clamp(20px,5vw,28px);font-weight:800;color:var(--c1);text-shadow:0 0 18px var(--c1);line-height:1.1}
.phase{display:flex;gap:5px;margin:9px 0 10px}
.phase span{flex:1;min-width:0;font-size:10px;text-align:center;padding:5px 0;border-radius:8px;background:#1a1e40;color:#7d83b3;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap;overflow:hidden}
.phase span.on{background:var(--c1);color:#14102a;font-weight:800;box-shadow:0 0 12px var(--c1)}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:7px}
.stat{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:7px 9px;min-width:0}
.stat b{display:block;font-size:18px;white-space:nowrap}
.stat small{font-size:11px;color:#9aa0c8;white-space:nowrap}
.gauge{height:8px;border-radius:5px;background:#1a1e40;margin-top:12px;overflow:hidden}
.gauge i{display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,#ff7a18,var(--c1));transition:width .8s}
button.btn{all:unset;box-sizing:border-box;width:100%;margin-top:12px;display:flex;align-items:center;justify-content:center;gap:10px;border-radius:14px;padding:12px;font-weight:800;letter-spacing:.08em;font-size:14px;border:1px solid var(--bc);color:var(--bc);background:rgba(255,255,255,.03);box-shadow:0 0 14px var(--glow2) inset;cursor:pointer;text-align:center}
button.btn:hover{background:rgba(255,255,255,.07)}
button.btn:active{transform:scale(.98)}
button.btn .dot{width:10px;height:10px}
.foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;font-size:11px;color:#8c92c0;margin-top:9px}
@media (prefers-reduced-motion: reduce){.ring,.fl,.smoke,.blink,.ember,.fan svg,.air i,.stove.on .body{animation:none}}
</style>
<ha-card><div class="ring"></div><div class="in" id="in"><div class="nf" id="nf"></div>
 <div class="top"><div><div class="sub" id="area"></div><div class="title" id="name"></div></div><div class="bt"><span class="dot" id="botdot"></span><span id="bottxt"></span></div></div>
 <div class="mid"><div class="stove" id="stove"><div class="body"></div><div class="air l"><i></i><i></i><i></i></div><div class="air r"><i></i><i></i><i></i></div><div class="fan l" style="color:#8a90c8"><svg viewBox="-10 -10 20 20"><g fill="currentColor"><path d="M0 0C1-4 4-7 6-6 7-4 3-1 0 0Z"/><path d="M0 0C4 1 7 4 6 6 4 7 1 3 0 0Z"/><path d="M0 0C-1 4-4 7-6 6-7 4-3 1 0 0Z"/><path d="M0 0C-4-1-7-4-6-6-4-7-1-3 0 0Z"/></g><circle r="1.6" fill="#0c0e24"/></svg></div><div class="lid"></div><div class="fan r" style="color:#8a90c8"><svg viewBox="-10 -10 20 20"><g fill="currentColor"><path d="M0 0C1-4 4-7 6-6 7-4 3-1 0 0Z"/><path d="M0 0C4 1 7 4 6 6 4 7 1 3 0 0Z"/><path d="M0 0C-1 4-4 7-6 6-7 4-3 1 0 0Z"/><path d="M0 0C-4-1-7-4-6-6-4-7-1-3 0 0Z"/></g><circle r="1.6" fill="#0c0e24"/></svg></div><div class="win" id="win"><canvas id="fire" style="position:absolute;inset:0;width:100%;height:100%"></canvas></div><div class="led" id="led"></div></div>
  <div><div class="state" id="state"></div><div class="phase" id="phase"></div><div class="stats" id="stats"></div></div></div>
 <div class="gauge"><i id="gauge"></i></div>
 <button class="btn" id="btn"><span class="dot" id="btndot"></span><span id="btntxt"></span></button>
 <div class="foot" id="foot"></div>
</div></ha-card>`;
    const $ = id => this.shadowRoot.getElementById(id);
    this.$ = $;
    $("btn").addEventListener("click", () => this._press());
    $("stove").addEventListener("click", () => this._moreInfo(this.c.entity));
    this._built = true;
    this._winKey = null;
  }

  // Potenza 1-5 dai watt: usa le soglie tarate (levels: [w1, w2, w3, w4, w5]) se ci sono.
  _level(w) {
    const L = this.c.levels;
    if (Array.isArray(L) && L.length === 5) {
      let best = 1, d = Infinity;
      L.forEach((v, i) => { const x = Math.abs(w - v); if (x < d) { d = x; best = i + 1; } });
      return best;
    }
    return Math.max(1, Math.min(5, Math.round((w - 50) / 11) + 1));
  }

  connectedCallback() { if (this._built) this._startFire(); }
  disconnectedCallback() {
    cancelAnimationFrame(this._raf); this._raf = null;
    this._disarm(); clearTimeout(this._blinkT); clearTimeout(this._fetchT);
  }

  _startFire() {
    if (this._raf || !this.isConnected) return;
    const cv = this.$ && this.$("fire"); if (!cv) return;
    const ctx = cv.getContext("2d"), dpr = Math.min(2, window.devicePixelRatio || 1);
    const Wd = 82, Hd = 80; cv.width = Wd * dpr; cv.height = Hd * dpr; ctx.scale(dpr, dpr);
    const P = [], PL = []; let last = performance.now();
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = now => {
      this._raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const f = this._fire || { ph: "off", level: 0 };
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, Wd, Hd);
      if (f.ph !== "off" && f.ph !== "unk") {
        const g = ctx.createRadialGradient(Wd / 2, Hd + 4, 2, Wd / 2, Hd + 4, f.ph === "run" ? 34 : 18);
        g.addColorStop(0, f.ph === "clean" ? "rgba(255,90,20,.35)" : "rgba(255,150,40,.95)"); g.addColorStop(1, "rgba(255,60,0,0)");
        ctx.fillStyle = g; ctx.fillRect(0, 0, Wd, Hd);
      }
      // caduta del pellet dalla coclea (in alto a sinistra) nel braciere
      if (!reduce && (f.ph === "run" || f.ph === "ign")) {
        const pr = f.ph === "run" ? 2 + f.level * 1.4 : 1.5;
        if (Math.random() < pr * dt) {
          const burst = 1 + Math.floor(Math.random() * (f.ph === "run" ? 3 : 2));
          for (let b = 0; b < burst; b++) PL.push({ x: 15 + Math.random() * 5, y: -4 - b * 5, vx: 9 + Math.random() * 8, vy: 4 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - .5) * 14 });
        }
      }
      if (f.ph !== "off" && f.ph !== "unk") { ctx.fillStyle = "#1c2048"; ctx.fillRect(8, 0, 18, 4); ctx.fillStyle = "#2c3266"; ctx.fillRect(8, 3, 18, 1.5); }
      ctx.globalCompositeOperation = "source-over";
      for (let i = PL.length - 1; i >= 0; i--) {
        const q = PL[i]; q.vy += 160 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.a += q.va * dt;
        if (q.y > Hd - 6) { PL.splice(i, 1); continue; }
        const heat = Math.max(0, (q.y - Hd * .45) / (Hd * .55));
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.a);
        ctx.fillStyle = `rgb(${Math.round(150 + 105 * heat)},${Math.round(105 + 40 * heat)},${Math.round(55 - 30 * heat)})`;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-1.7, -3.2, 3.4, 6.4, 1.5) : ctx.rect(-1.7, -3.2, 3.4, 6.4); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.fillRect(-1, -2.2, .8, 4.2);
        ctx.restore();
      }
      const rate = f.ph === "run" ? 45 + f.level * 22 : f.ph === "ign" ? 14 : f.ph === "clean" ? 10 : 0;
      const n = reduce ? 0 : rate * dt + (Math.random() < (rate * dt) % 1 ? 1 : 0);
      for (let i = 0; i < Math.floor(n); i++) {
        const smoke = f.ph === "clean";
        const spread = f.ph === "run" ? 12 + f.level * 3 : 7;
        P.push({ x: Wd / 2 + (Math.random() + Math.random() - 1) * spread, y: Hd + 2, vx: (Math.random() - .5) * 8,
          vy: -(smoke ? 14 + Math.random() * 10 : (f.ph === "run" ? 34 + f.level * 7 : 18) + Math.random() * 22),
          life: 0, max: smoke ? 2.4 : .55 + Math.random() * (f.ph === "run" ? .35 + f.level * .05 : .3),
          r: smoke ? 5 + Math.random() * 4 : (f.ph === "run" ? 6 + f.level * .9 : 4) + Math.random() * 4, smoke, seed: Math.random() * 6 });
      }
      ctx.globalCompositeOperation = "lighter";
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i]; p.life += dt;
        if (p.life >= p.max) { P.splice(i, 1); continue; }
        const k = p.life / p.max;
        p.x += (p.vx + Math.sin(now / 160 + p.seed) * 9 * k) * dt; p.y += p.vy * dt;
        p.vx += (Wd / 2 - p.x) * dt * 1.8;
        const r = p.smoke ? p.r * (1 + k * 1.6) : p.r * (1 - k * .75);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        if (p.smoke) {
          ctx.globalCompositeOperation = "source-over";
          g.addColorStop(0, `rgba(175,185,215,${.22 * (1 - k)})`); g.addColorStop(1, "rgba(175,185,215,0)");
        } else {
          const a = (1 - k) * .55;
          const col = k < .25 ? [255, 245, 200] : k < .5 ? [255, 190, 60] : k < .75 ? [255, 110, 20] : [200, 40, 10];
          g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${a})`); g.addColorStop(.5, `rgba(${col[0]},${Math.max(0, col[1] - 60)},0,${a * .45})`); g.addColorStop(1, "rgba(120,20,0,0)");
        }
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        if (p.smoke) ctx.globalCompositeOperation = "lighter";
      }
      if (f.ph === "run" && !reduce && Math.random() < .04 * f.level) P.push({ x: Wd / 2 + (Math.random() - .5) * 20, y: Hd - 10, vx: (Math.random() - .5) * 30, vy: -60 - Math.random() * 40, life: 0, max: .5, r: 1.6, smoke: false, seed: 0 });
      if (f.ph === "off" || f.ph === "unk") { if (!P.length && !PL.length) { cancelAnimationFrame(this._raf); this._raf = null; ctx.clearRect(0, 0, Wd, Hd); } }
    };
    this._raf = requestAnimationFrame(tick);
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  // What the confirmation depends on: stove phase + SwitchBot state@last_changed
  _armSnap() {
    const h = this._h, c = this.c; if (!h || !c) return "";
    const s = h.states[c.entity], bot = h.states[c.switchbot];
    return [s ? this._phase(this._n(c.entity)) : "-", bot ? `${bot.state}@${bot.last_changed}` : "-"].join("|");
  }
  _disarm() {
    clearTimeout(this._armT); this._armT = null;
    if (this._armed) { this._armed = null; this._render(); }
  }
  async _press() {
    const h = this._h, c = this.c, bot = h && h.states[c.switchbot];
    if (!this._armed) {
      if (!h || !h.states[c.entity] || !bot || bot.state === "unavailable") return;
      // first tap: store the exact command, its entity and what it depends on
      this._armed = { domain: "switch", service: "turn_on", entity: c.switchbot, snap: this._armSnap() };
      this.$("btntxt").textContent = this.t.sure;
      clearTimeout(this._armT); this._armT = setTimeout(() => this._disarm(), 3000);
      return;
    }
    const a = this._armed; this._armed = null; clearTimeout(this._armT); this._armT = null;
    if (a.entity !== c.switchbot || a.snap !== this._armSnap()) { this._render(); return; }
    this._sentAt = Date.now(); this._sendErr = false;
    try { await h.callService(a.domain, a.service, { entity_id: a.entity }); }
    catch (e) { this._sendErr = true; }
    this._render();
    clearTimeout(this._blinkT); this._blinkT = setTimeout(() => this._render(), 31000);
    clearTimeout(this._fetchT); this._fetchT = setTimeout(() => this._fetch(), 20000);
  }

  _render() {
    if (!this._h || !this._built) return;
    const c = this.c, t = this.t, $ = this.$;
    // main entity missing (typo, renamed): say so inside the card, recover when it appears
    const miss = !this._h.states[c.entity];
    $("in").classList.toggle("nfon", miss);
    $("nf").textContent = miss ? `${t.nf}: ${c.entity}` : "";
    const w = this._n(c.entity);
    const ph = this._phase(w);
    const colors = { run: ["#FFD700", "#ff7a1855", "#ff7a1888"], ign: ["#FF8A1E", "#ff3b0033", "#ff6a0066"], clean: ["#7FD4FF", "#4aa8ff22", "#4aa8ff55"], off: ["#FF3B3B", "#ff3b3b22", "#ff3b3b44"], unk: ["#8c92c0", "#ffffff11", "#ffffff22"] }[ph];
    const card = this.shadowRoot.querySelector("ha-card");
    card.style.setProperty("--c1", colors[0]); card.style.setProperty("--glow", colors[1]); card.style.setProperty("--glow2", colors[2]);
    card.style.setProperty("--psc-shadow", `0 0 18px ${colors[0]}55`);

    // SwitchBot: verde se raggiungibile e ultimo comando riuscito, rosso altrimenti
    const bot = this._h.states[c.switchbot];
    const reachable = bot && !["unavailable", "unknown"].includes(bot.state);
    const ok = reachable && bot.attributes.last_run_success !== false && !this._sendErr;
    const recent = this._sentAt && Date.now() - this._sentAt < 30000;
    const dot = ok ? "#2BE36B" : "#FF2E2E";
    for (const id of ["botdot", "btndot"]) {
      const d = $(id); d.style.setProperty("--dot", dot); d.classList.toggle("blink", recent || !ok);
    }
    $("bottxt").textContent = !reachable ? t.botKo : !ok ? t.botFail : recent ? t.botSent : t.botOk;

    $("area").textContent = c.area || "";
    $("name").textContent = c.name;
    $("state").textContent = t[ph];
    $("phase").innerHTML = [["ign", t.pIgn], ["run", t.pRun], ["clean", t.pClean]].map(([k, l]) => `<span class="${ph === k ? "on" : ""}">${PSC_ESC(l)}</span>`).join("");

    // finestrella: fuoco a particelle su canvas (fiamme, brace, fumo di pulizia o buio)
    $("stove").style.opacity = ph === "off" || ph === "unk" ? ".75" : "1";
    $("stove").classList.toggle("on", ph !== "off" && ph !== "unk");
    const lastMin = (this._buf || []).filter(x => Date.now() - x.t < 60000);
    const avgW = lastMin.length >= 3 ? lastMin.reduce((a, x) => a + x.v, 0) / lastMin.length : w;
    const level = ph === "run" && w != null ? this._level(avgW) : ph === "ign" ? 2 : 0;
    this._fire = { ph, level };
    // ventole: più veloci con la potenza; in accensione/pulizia girano piano
    const fs = ph === "run" ? 1.1 - level * .16 : ph === "clean" ? 0.9 : 1.4;
    const st = $("stove"); st.style.setProperty("--fs", `${fs.toFixed(2)}s`); st.style.setProperty("--as", `${(fs * 1.6).toFixed(2)}s`);
    st.querySelectorAll(".fan").forEach(f => { f.style.color = ph === "off" || ph === "unk" ? "#8a90c8" : colors[0]; });
    this._startFire();
    $("led").innerHTML = [1, 2, 3, 4, 5].map(i => `<i class="${i <= level ? "on" : ""}"></i>`).join("");

    const room = this._n(c.room_temperature), out = this._n(c.outdoor_temperature);
    const price = this._n(c.price);
    const euro = kwh => kwh != null && price != null ? ` · ${this._fmt(kwh * price, 2)} €` : "";
    const mins = this._session ? Math.max(0, Math.round((Date.now() - this._session) / 60000)) : null;
    const dur = mins == null ? "—" : mins >= 60 ? `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}'` : `${mins}'`;
    const S = (b, s) => `<div class="stat"><b>${PSC_ESC(b)}</b><small>${PSC_ESC(s)}</small></div>`;
    const W = w == null ? "—" : `${Math.round(w)} W`;
    let stats;
    if (ph === "run") stats = S(W, t.now) + S(level === 5 ? "Max" : `${level} / 5`, t.power) + S(dur, t.since) + S(`${this._fmt(this._today, 1)} kWh`, t.today + euro(this._today));
    else if (ph === "ign") stats = S(W, w >= c.ignition_above ? t.glow : t.now) + S(mins == null ? "—" : `${mins}'`, t.of.replace("{m}", this._fmt(c.ignition_minutes, c.ignition_minutes % 1 ? 1 : 0))) + S(room == null ? "—" : `${this._fmt(room)}°`, t.room) + S(`${this._fmt(this._today, 1)} kWh`, t.today + euro(this._today));
    else if (ph === "clean") stats = S(W, t.cleaning) + S(dur, t.since) + S(room == null ? "—" : `${this._fmt(room)}°`, t.room) + S(`${this._fmt(this._today, 1)} kWh`, t.today + euro(this._today));
    else stats = S(W, t.standby) + S(`${this._fmt(this._week, 1)} kWh`, t.week) + S(room == null ? "—" : `${this._fmt(room)}°`, t.room) + S(price != null && this._week != null ? `${this._fmt(this._week * price, 2)} €` : "—", t.week);
    $("stats").innerHTML = stats;

    const pct = ph === "run" ? 20 + level * 16 : ph === "ign" ? Math.min(95, ((mins || 0) / c.ignition_minutes) * 100) : ph === "clean" ? 30 : 2;
    $("gauge").style.width = `${pct}%`;

    const off = ph === "off" || ph === "unk";
    $("btn").style.setProperty("--bc", ok ? colors[0] : "#FF2E2E");
    const label = off ? t.btnOn : t.btnOff;
    if (!this._armed) $("btntxt").textContent = ok ? label : `${t.retry} · ${label.split(" · ")[1]}`;

    const lastT = bot ? new Date(bot.last_changed) : null;
    const hm = lastT ? lastT.toLocaleTimeString(this._loc, { hour: "2-digit", minute: "2-digit" }) : "";
    $("foot").innerHTML = [room != null ? `\u{1f321} ${t.room2} ${this._fmt(room)}°` : "", out != null ? `${t.out} ${this._fmt(out)}°` : "", ok ? (hm ? `${t.last} ${hm} ✓` : "") : `${t.lastKo} ✕`]
      .filter(Boolean).map(x => `<span>${PSC_ESC(x)}</span>`).join("");
  }
}

if (!customElements.get("pellet-stove-card")) customElements.define("pellet-stove-card", PelletStoveCard);
window.customCards = window.customCards || [];
if (!window.customCards.find(x => x.type === "pellet-stove-card")) {
  window.customCards.push({ type: "pellet-stove-card", name: "Pellet Stove Card", description: "Scheda animata per stufa a pellet con presa smart e SwitchBot", preview: false });
}
console.info(`%c PELLET-STOVE-CARD %c ${PSC_VERSION} `, "background:#FF8A1E;color:#14102a;font-weight:700", "background:#14102a;color:#FFD700");
