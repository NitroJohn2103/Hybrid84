'use strict';
/* HYBRID 84 – ett pass i taget.
   All data ligger lokalt i localStorage. Ingen server, ingen inloggning. */

const KEY = 'hybrid84-data';
const WKEY = 'hybrid84-workout';
const WORK_SEC = 20 * 60;
const REST_SEC = 60;
const CHECKIN_EVERY = 4; // avstämning var fjärde vecka
const CYCLE = ['A', 'run', 'B', 'run'];
const TYPES = {
  A: { label: 'Pass A', sub: 'Överkropp och mage', short: 'A' },
  B: { label: 'Pass B', sub: 'Ben, bål och puls', short: 'B' },
  run: { label: 'Löpning', sub: 'Lugnt, intervaller eller tempo', short: 'Löp' },
};
const RUN_KINDS = { easy: 'Lugnt', interval: 'Intervaller', tempo: 'Tempo' };
const DEFAULT_TEMPLATES = {
  A: [
    { name: 'Enarmsrodd', reps: '10 per arm' },
    { name: 'Floor press', reps: '10 per arm' },
    { name: 'Jorden runt med uppercut', reps: '8 per sida' },
    { name: 'Bicepscurl', reps: '12' },
    { name: 'Side crunch', reps: '12 per sida' },
  ],
  B: [
    { name: 'Goblet squat', reps: '12–15' },
    { name: 'Kettlebell swings', reps: '10–15' },
    { name: 'Rumänska marklyft', reps: '12' },
    { name: 'Tridents', reps: '10' },
    { name: 'Leg pass over', reps: '16 totalt' },
    { name: 'Kneeling halos', reps: '6 per håll' },
  ],
};

/* ---------- Hjälpare ---------- */
const clone = o => JSON.parse(JSON.stringify(o));
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.').trim()); return Number.isFinite(n) ? n : null; };
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtN = (n, dec = 1) => (n ?? 0).toLocaleString('sv-SE', { maximumFractionDigits: dec, minimumFractionDigits: 0 });
const signed = (n, dec = 1) => (n > 0 ? '+' : '') + fmtN(n, dec);
const mmss = sec => { sec = Math.max(0, Math.round(sec)); return `${Math.floor(sec / 60)}:${pad(sec % 60)}`; };
const hmm = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)} min`; };
const paceStr = (km, sec) => (km > 0 && sec > 0 ? mmss(sec / km) : '–');

const ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ds(new Date());
const parseDs = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDs(s); d.setDate(d.getDate() + n); return ds(d); };
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
const WD = ['sön', 'mån', 'tis', 'ons', 'tor', 'fre', 'lör'];
const MON = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const fmtDate = s => { const d = parseDs(s); return `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };
const fmtShort = s => { const d = parseDs(s); return `${d.getDate()}/${d.getMonth() + 1}`; };

/* ---------- Data ---------- */
function defaults() {
  return {
    version: 1,
    templates: clone(DEFAULT_TEMPLATES),
    periods: [],
    activePeriodId: null,
    measurements: [],
    settings: { sound: true, vibrate: true },
  };
}
function normalize(r) {
  const d = defaults();
  return {
    ...d, ...r,
    templates: { ...d.templates, ...(r.templates || {}) },
    settings: { ...d.settings, ...(r.settings || {}) },
    periods: (r.periods || []).map(p => ({ days: {}, checkins: {}, shifts: {}, extras: {}, ...p })),
    measurements: r.measurements || [],
  };
}
function load() {
  try { const r = JSON.parse(localStorage.getItem(KEY)); if (r && r.version) return normalize(r); } catch (e) { /* tom */ }
  return defaults();
}
function save() { localStorage.setItem(KEY, JSON.stringify(db)); }

let db = load();
const active = () => db.periods.find(p => p.id === db.activePeriodId) || null;
const getP = id => db.periods.find(p => p.id === id) || active();
const dayOf = (p, s = today()) => diffDays(p.startDate, s) + 1;
const dateOf = (p, day) => addDays(p.startDate, day - 1);
const weekOf = day => Math.ceil(day / 7);

/* ---------- Planering ----------
   Cykeln A → Löp → B → Löp går bara vidare på genomförda pass. Vila, ej genomfört och
   oregistrerade dagar bakåt i tiden lämnar nästa pass väntande. Kommande dagar antas bli av. */
function horizon(p) {
  const keys = Object.keys(p.days).map(Number);
  const last = Math.max(1, dayOf(p), ...keys);
  return Math.ceil((last + 14) / 7) * 7; // minst två veckor framåt, hela veckor
}
function plan(p, len = horizon(p)) {
  const t = dayOf(p);
  let ptr = 0;
  const out = [];
  for (let d = 1; d <= len; d++) {
    ptr += p.shifts?.[d] || 0; // "Byt pass": cykeln hoppar fram från den dagen
    const e = p.days[d] || null;
    const pos = ptr % 4;
    const planned = CYCLE[pos];
    let state;
    if (e) { state = e.status; if (e.status === 'done') ptr++; }
    else if (d >= t) { state = 'planned'; ptr++; }
    else state = 'missed';
    const extras = p.extras?.[d] || [];
    ptr += extras.length; // extra pass samma dag räknas som genomförda pass i cykeln
    out.push({ day: d, date: dateOf(p, d), planned, pos, entry: e, extras, state, isToday: d === t, isFuture: d > t });
  }
  return out;
}
/* Gör så att dagen får passet `type`: cykeln hoppar fram till närmaste sådant pass. */
function shiftTo(p, day, type) {
  const { planned, pos } = plan(p, Math.max(horizon(p), day))[day - 1];
  if (planned === type) return;
  let k = 1;
  while (CYCLE[(pos + k) % 4] !== type) k++;
  p.shifts = p.shifts || {};
  p.shifts[day] = ((p.shifts[day] || 0) + k) % 4;
}
function doneEntries(p) {
  const main = Object.entries(p.days).map(([k, e]) => ({ day: +k, ...e }));
  const extra = Object.entries(p.extras || {}).flatMap(([k, list]) => list.map((e, i) => ({ day: +k, x: i, ...e })));
  return [...main, ...extra]
    .filter(e => e.status === 'done')
    .sort((a, b) => a.day - b.day || (a.x ?? -1) - (b.x ?? -1));
}
/* x saknas = dagens huvudpass, 'new' = nytt extrapass, tal = befintligt extrapass */
const getEntry = (p, day, x) => (x == null || x === '' ? p.days[day] : x === 'new' ? null : p.extras?.[day]?.[+x]) || null;
function putEntry(p, day, x, entry) {
  if (x == null || x === '') { p.days[day] = entry; return; }
  p.extras = p.extras || {};
  const list = p.extras[day] || (p.extras[day] = []);
  if (x === 'new') list.push(entry); else list[+x] = entry;
}
function totals(p, uptoDay = Infinity) {
  const t = { a: 0, b: 0, strength: 0, runs: 0, km: 0, sec: 0, rounds: [] };
  for (const e of doneEntries(p)) {
    if (e.day > uptoDay) continue;
    if (e.type === 'run') { t.runs++; t.km += e.km || 0; t.sec += e.timeSec || 0; }
    else {
      e.type === 'A' ? t.a++ : t.b++;
      t.strength++;
      t.sec += e.durationSec || 0;
      if (e.rounds != null) t.rounds.push(e.rounds);
    }
  }
  return t;
}
/* Följsamhet: genomförda pass av de träningsdagar som passerat (vilodagar räknas inte emot). */
function adherence(p) {
  const t = Math.min(dayOf(p), horizon(p));
  let done = 0, due = 0;
  for (let d = 1; d <= t; d++) {
    const e = p.days[d];
    if (e?.status === 'rest') continue;
    if (d === t && !e) continue; // dagens pass är inte missat än
    due++;
    if (e?.status === 'done') done++;
  }
  return due ? Math.round(done / due * 100) : 100;
}
function weekly(p) {
  const n = Math.max(1, weekOf(Math.max(dayOf(p), ...Object.keys(p.days).map(Number), 1)));
  const w = Array.from({ length: n }, (_, i) => ({ label: 'V' + (i + 1), pass: 0, km: 0, min: 0 }));
  for (const e of doneEntries(p)) {
    const i = weekOf(e.day) - 1;
    if (!w[i]) continue;
    w[i].pass++;
    if (e.type === 'run') { w[i].km += e.km || 0; w[i].min += (e.timeSec || 0) / 60; }
    else w[i].min += (e.durationSec || 0) / 60;
  }
  return w;
}
const sortedMeas = () => [...db.measurements].sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0));
function baseline(p, field) {
  const m = sortedMeas().filter(x => x[field] != null);
  const before = m.filter(x => x.date <= p.startDate);
  return (before.length ? before[before.length - 1] : m[0])?.[field] ?? null;
}
function dueCheckin(p) {
  const w = Math.floor((dayOf(p)) / 7 / CHECKIN_EVERY) * CHECKIN_EVERY;
  for (let k = w; k >= CHECKIN_EVERY; k -= CHECKIN_EVERY) if (!p.checkins[k]) return k;
  return null;
}

/* ---------- Gränssnitt: ramverk ---------- */
let tab = 'idag';
let calPid = null;
const drafts = { A: null, B: null };

function render() {
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#view').innerHTML = VIEWS[tab]();
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}
function sheet(html) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
  document.body.appendChild(bg);
  return bg.querySelector('.sheet');
}
function closeSheet() { $$('.sheet-bg').forEach(x => x.remove()); }

const stepper = (name, v) => `<div class="stepper" data-name="${name}"><button type="button" data-step="-1">−</button><output>${v ?? 0}</output><button type="button" data-step="1">+</button></div>`;
const rpeChips = v => `<div class="chips rpe">${Array.from({ length: 10 }, (_, i) => `<button type="button" data-val="${i + 1}" class="${v === i + 1 ? 'on' : ''}">${i + 1}</button>`).join('')}</div>`;
const typeChips = v => `<div class="chips types" data-req="1">${['A', 'B', 'run'].map(k => `<button type="button" data-val="${k}" class="${v === k ? 'on' : ''}">${TYPES[k].label}</button>`).join('')}</div>`;
const readChips = (root, sel) => { const b = $(sel + ' button.on', root); return b ? b.dataset.val : null; };
const exList = list => `<ul class="exlist">${list.map(x => `<li><span>${esc(x.name)}</span><span>${esc(x.reps)}</span></li>`).join('')}</ul>`;
const typeClass = t => 'c-' + (t === 'run' ? 'run' : t === 'B' ? 'b' : 'a');

function entryLine(e) {
  if (e.status === 'rest') return { s1: 'Vilodag', s2: '' };
  if (e.status === 'skipped') return { s1: 'Ej genomfört', s2: e.type ? TYPES[e.type].label : '' };
  if (e.type === 'run') {
    const bits = [`${fmtN(e.km, 2)} km`, e.timeSec ? mmss(e.timeSec) : null, e.km && e.timeSec ? `${paceStr(e.km, e.timeSec)} /km` : null, e.hr ? `${e.hr} bpm` : null, e.rpe ? `RPE ${e.rpe}` : null];
    return { s1: `Löpning${e.kind ? ' ' + RUN_KINDS[e.kind].toLowerCase() : ''} · ${bits.filter(Boolean).join(' · ')}`, s2: e.comment || '' };
  }
  const bits = [`${e.rounds ?? 0} rundor`, e.durationSec ? mmss(e.durationSec) : null, e.rpe ? `RPE ${e.rpe}` : null];
  return { s1: `${TYPES[e.type].label} · ${bits.filter(Boolean).join(' · ')}`, s2: e.comment || '' };
}
const extrasHtml = (p, day, list, edit = false) => (list || []).map((x, i) => {
  const l = entryLine(x);
  return `<div class="summary"><div class="s1">+ ${esc(l.s1)}</div>${l.s2 ? `<div class="s2">${esc(l.s2)}</div>` : ''}
    ${edit ? `<div class="row"><button class="btn2" data-act="logForm" data-pid="${p.id}" data-day="${day}" data-type="${x.type}" data-x="${i}">Redigera</button><button class="btn2 danger" data-act="delExtra" data-pid="${p.id}" data-day="${day}" data-x="${i}">Ta bort</button></div>` : ''}</div>`;
}).join('');
const summaryBox = e => { const l = entryLine(e); return `<div class="summary"><div class="s1">${esc(l.s1)}</div>${l.s2 ? `<div class="s2">${esc(l.s2)}</div>` : ''}</div>`; };

/* ---------- Vy: Idag ---------- */
const BRAND = `<header class="brand"><h1>HYBRID <b>84</b></h1><p>Ett pass i taget.</p></header>`;

function viewIdag() {
  const p = active();
  if (!p) {
    return BRAND + `<section class="card welcome">
      <div class="big84">84</div>
      <p class="muted">Kettlebell 16 kg, 20 minuter. Lugn löpning däremellan.</p>
      <div class="cycle"><span class="pill c-a">PASS A</span><span class="pill c-run">LÖP</span><span class="pill c-b">PASS B</span><span class="pill c-run">LÖP</span></div>
      <label class="lbl">Startdatum</label>
      <input type="date" id="startDate" value="${today()}">
      <label class="lbl">Första passet</label>
      <div class="chips types" data-req="1" id="firstType">${['A', 'run', 'B'].map(k => `<button type="button" data-val="${k}" class="${k === 'A' ? 'on' : ''}">${TYPES[k].label}</button>`).join('')}</div>
      <button class="btn big" data-act="startPeriod">STARTA</button>
    </section>`;
  }
  const d = dayOf(p);
  if (d < 1) {
    return BRAND + `<section class="card"><h3>Du startar ${fmtDate(p.startDate)}</h3><p class="muted">Om ${1 - d} ${1 - d === 1 ? 'dag' : 'dagar'}. Första passet är Pass A.</p>
      <button class="btn2" data-act="tab" data-tab="installningar">Ändra startdatum</button></section>`;
  }
  const pl = plan(p);
  const cur = pl[d - 1];
  const e = cur.entry;
  const type = e?.status === 'done' ? e.type : cur.planned;
  const T = totals(p);
  const due = dueCheckin(p);
  const inProgress = W && W.periodId === p.id && W.day === d;

  let body;
  if (inProgress) {
    body = `<button class="btn big" data-act="openWorkout">FORTSÄTT PASSET</button>`;
  } else if (e?.status === 'done') {
    body = `<div class="type" style="color:var(--green)">✓ Genomfört</div>${summaryBox(e)}${extrasHtml(p, d, cur.extras)}
      <div class="row"><button class="btn2" data-act="openDay" data-day="${d}">Ändra</button><button class="btn2" data-act="addExtra" data-pid="${p.id}" data-day="${d}">+ Lägg till pass</button></div>`;
  } else if (e) {
    body = summaryBox(e) + `<p class="note">Nästa pass i cykeln väntar: ${TYPES[cur.planned].label}.</p>
      <div class="row"><button class="btn2" data-act="openDay" data-day="${d}">Ändra</button></div>`;
  } else if (type === 'run') {
    body = `<button class="btn big" data-act="logForm" data-day="${d}" data-type="run">REGISTRERA LÖPRUNDA</button>
      <div class="row" style="justify-content:space-between"><button class="link" data-act="switchType" data-day="${d}">Byt pass</button>
      <button class="link" data-act="setStatus" data-day="${d}" data-status="rest">Vilodag idag</button></div>`;
  } else {
    body = exList(db.templates[type]) + `<button class="btn big" data-act="startWorkout" data-day="${d}" data-type="${type}">STARTA ${TYPES[type].label.toUpperCase()}</button>
      <div class="row" style="justify-content:space-between"><button class="link" data-act="logForm" data-day="${d}" data-type="${type}">Logga utan timer</button>
      <button class="link" data-act="switchType" data-day="${d}">Byt pass</button>
      <button class="link" data-act="setStatus" data-day="${d}" data-status="rest">Vila</button></div>`;
  }
  const cls = e && e.status !== 'done' ? 'c-' + e.status : (e?.status === 'done' ? 'c-done' : typeClass(type));
  const next = pl[d];
  const runHint = type === 'run' ? '' : `<p class="sub">${TYPES[type].sub} · 20 min · vila 60 s</p>`;

  return BRAND + `
    <section class="card">
      <div class="hero">
        <div class="day">${d}<small>dag</small></div>
        <div class="week"><b>Vecka ${weekOf(d)}</b>${fmtDate(cur.date)}</div>
      </div>
      <div class="bar"><i style="width:${adherence(p)}%"></i></div>
    </section>
    ${due ? `<div class="banner"><div><b>Avstämning vecka ${due}</b><br><span class="muted">Väg dig och mät midjan.</span></div><button data-act="checkin" data-w="${due}">Gör nu</button></div>` : ''}
    <section class="card today ${cls}">
      <div class="type">Idag</div>
      <div class="title">${e?.status === 'rest' ? 'Vila' : TYPES[type].label}</div>
      ${e?.status === 'rest' ? '<p class="sub">Återhämtning räknas också.</p>' : runHint}
      ${body}
    </section>
    <div class="tiles">
      <div class="tile"><div class="v">${T.strength}</div><div class="k">Styrkepass</div></div>
      <div class="tile"><div class="v">${T.runs}</div><div class="k">Löppass</div></div>
      <div class="tile"><div class="v">${fmtN(T.km, 1)}<small>km</small></div><div class="k">Total löpdistans</div></div>
      <div class="tile"><div class="v">${adherence(p)}<small>%</small></div><div class="k">Följsamhet</div></div>
    </div>
    ${next ? `<p class="note" style="text-align:center">Imorgon: ${next.entry?.status === 'rest' ? 'Vila' : TYPES[next.planned].label}</p>` : ''}`;
}

/* ---------- Vy: Kalender ---------- */
function viewKalender() {
  const p = calPid ? getP(calPid) : active();
  if (!p) return `<h2>Kalender</h2><p class="empty">Starta under Idag.</p>`;
  const pl = plan(p);
  const t = dayOf(p);
  const weeks = pl.length / 7;
  let grid = '';
  for (let w = 0; w < weeks; w++) {
    grid += `<div class="wk ${weekOf(t) === w + 1 ? 'now' : ''}">V${w + 1}</div>`;
    for (let i = 0; i < 7; i++) {
      const x = pl[w * 7 + i];
      const ty = x.state === 'done' ? x.entry.type : (x.entry?.type || x.planned);
      let cls, lab;
      if (x.state === 'done') { cls = 'done'; lab = TYPES[ty].short; }
      else if (x.state === 'rest') { cls = 'rest'; lab = 'Vila'; }
      else if (x.state === 'skipped') { cls = 'skipped'; lab = TYPES[ty].short; }
      else if (x.state === 'missed') { cls = 'missed'; lab = '–'; }
      else { cls = ty === 'run' ? 'run' : ty.toLowerCase(); lab = TYPES[ty].short; }
      if (x.extras.length) lab = x.extras.length === 1 && (lab + TYPES[x.extras[0].type].short).length <= 4 ? `${lab}+${TYPES[x.extras[0].type].short}` : `${lab} +${x.extras.length}`;
      if (x.isFuture) cls += ' future';
      if (x.isToday) cls += ' today';
      grid += `<button class="cell ${cls}" data-act="openDay" data-day="${x.day}" data-pid="${p.id}"><b>${x.day}</b><span>${lab}</span></button>`;
    }
  }
  const sel = db.periods.length > 1
    ? `<select data-calpid>${db.periods.map(q => `<option value="${q.id}" ${q.id === p.id ? 'selected' : ''}>${esc(q.name)}</option>`).join('')}</select>` : '';
  return `<div class="calhead"><h2>Kalender</h2>${sel}</div>
    <div class="legend"><span><i style="background:var(--blue)"></i>Pass A</span><span><i style="background:var(--purple)"></i>Pass B</span><span><i style="background:var(--orange)"></i>Löpning</span><span><i style="background:var(--green)"></i>Genomfört</span><span><i style="background:var(--grey)"></i>Vila</span><span><i style="border:1.5px solid var(--red)"></i>Ej genomfört</span></div>
    <div class="cal">${grid}</div>
    <p class="note">Start ${fmtDate(p.startDate)}. Tryck på en dag för att registrera eller ändra. Kalendern växer vecka för vecka.</p>`;
}

/* ---------- Vy: Statistik ---------- */
function lineChart(pts, { color = 'var(--orange)', fmt = v => fmtN(v, 1) } = {}) {
  if (!pts.length) return `<p class="empty">Ingen data än.</p>`;
  const W = 320, H = 150, L = 34, R = 12, T = 20, B = 22;
  const ys = pts.map(p => p.y);
  let mn = Math.min(...ys), mx = Math.max(...ys);
  if (mn === mx) { mn -= 1; mx += 1; }
  const padY = (mx - mn) * 0.15; mn -= padY; mx += padY;
  const x = i => pts.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (pts.length - 1);
  const y = v => T + (1 - (v - mn) / (mx - mn)) * (H - T - B);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const grid = [mx - padY, (mn + mx) / 2, mn + padY].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#2a2a30"/><text x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${fmt(v)}</text>`).join('');
  const last = pts[pts.length - 1];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${grid}
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.y)}" r="${pts.length > 30 ? 2 : 3.5}" fill="${color}"/>`).join('')}
    <text class="val" x="${Math.min(x(pts.length - 1), W - R)}" y="${y(last.y) - 9}" text-anchor="end">${fmt(last.y)}</text>
    <text x="${x(0)}" y="${H - 6}" text-anchor="start">${esc(pts[0].label)}</text>
    ${pts.length > 1 ? `<text x="${x(pts.length - 1)}" y="${H - 6}" text-anchor="end">${esc(last.label)}</text>` : ''}
  </svg>`;
}
function barChart(bars, { color = 'var(--orange)', fmt = v => fmtN(v, 1) } = {}) {
  if (!bars.length || bars.every(b => !b.value)) return `<p class="empty">Ingen data än.</p>`;
  bars = bars.slice(-16);
  const W = 320, H = 150, T = 18, B = 22;
  const mx = Math.max(...bars.map(b => b.value)) || 1;
  const slot = (W - 8) / bars.length, bw = Math.min(28, slot * 0.68);
  const every = Math.ceil(bars.length / 12);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
    <line x1="0" x2="${W}" y1="${H - B}" y2="${H - B}" stroke="#2a2a30"/>
    ${bars.map((b, i) => {
      const h = b.value / mx * (H - T - B);
      const cx = 4 + slot * i + slot / 2;
      return `<rect x="${cx - bw / 2}" y="${H - B - h}" width="${bw}" height="${Math.max(h, b.value ? 2 : 0)}" rx="4" fill="${color}"/>
        ${b.value && bars.length <= 16 ? `<text class="val" x="${cx}" y="${H - B - h - 5}" text-anchor="middle">${fmt(b.value)}</text>` : ''}
        ${i % every === 0 ? `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(b.label)}</text>` : ''}`;
    }).join('')}
  </svg>`;
}
function checkinBlock(p, w) {
  const c = p.checkins[w];
  const d = dayOf(p);
  if (!c) {
    return `<div class="ck"><div class="h">Vecka ${w}${d >= w * 7 ? `<button class="btn2" style="flex:none" data-act="checkin" data-w="${w}">Gör avstämningen</button>` : `<span>Öppnar dag ${w * 7}</span>`}</div></div>`;
  }
  const T = totals(p, w * 7);
  const bw = baseline(p, 'weight'), bm = baseline(p, 'waist');
  const dw = c.weight != null && bw != null ? c.weight - bw : null;
  const dm = c.waist != null && bm != null ? c.waist - bm : null;
  const avg = T.rounds.length ? T.rounds.reduce((a, b) => a + b, 0) / T.rounds.length : 0;
  return `<div class="ck"><div class="h">Vecka ${w}<span>${fmtDate(c.date)} <button class="link" data-act="checkin" data-w="${w}">Ändra</button></span></div>
    <div class="g">
      <div><b>${c.weight != null ? fmtN(c.weight) : '–'}</b><small>kg ${dw != null ? `<span class="${dw < 0 ? 'good' : ''}">${signed(dw)}</span>` : ''}</small></div>
      <div><b>${c.waist != null ? fmtN(c.waist) : '–'}</b><small>cm midja ${dm != null ? `<span class="${dm < 0 ? 'good' : ''}">${signed(dm)}</span>` : ''}</small></div>
      <div><b>${T.strength + T.runs}</b><small>pass</small></div>
      <div><b>${fmtN(T.km, 1)}</b><small>km löpning</small></div>
      <div><b>${fmtN(avg, 1)}</b><small>snittrundor</small></div>
      <div><b>${hmm(T.sec)}</b><small>träningstid</small></div>
    </div>${c.note ? `<p class="note">${esc(c.note)}</p>` : ''}</div>`;
}
function viewStatistik() {
  const p = active();
  const meas = sortedMeas();
  let html = `<h2>Statistik</h2>`;
  if (p) {
    const T = totals(p);
    const wk = weekly(p);
    const str = doneEntries(p).filter(e => e.type !== 'run');
    const runs = doneEntries(p).filter(e => e.type === 'run' && e.km > 0 && e.timeSec > 0);
    const avg = T.rounds.length ? T.rounds.reduce((a, b) => a + b, 0) / T.rounds.length : 0;
    const maxW = Math.floor(dayOf(p) / 7 / CHECKIN_EVERY) * CHECKIN_EVERY + CHECKIN_EVERY;
    const cks = []; for (let w = CHECKIN_EVERY; w <= maxW; w += CHECKIN_EVERY) cks.push(w);
    html += `<div class="tiles">
        <div class="tile"><div class="v">${T.strength + T.runs}</div><div class="k">Genomförda pass</div></div>
        <div class="tile"><div class="v">${Math.floor(Math.round(T.sec / 60) / 60)}:${pad(Math.round(T.sec / 60) % 60)}<small>h</small></div><div class="k">Total träningstid</div></div>
        <div class="tile"><div class="v">${fmtN(avg, 1)}</div><div class="k">Snitt rundor/pass</div></div>
        <div class="tile"><div class="v">${fmtN(T.km, 1)}<small>km</small></div><div class="k">Löpning totalt</div></div>
      </div>
      <section class="card"><h3>Avstämningar</h3>${cks.reverse().map(w => checkinBlock(p, w)).join('')}</section>
      <section class="card"><h3>Kroppsvikt (kg)</h3>${lineChart(meas.filter(m => m.weight != null).map(m => ({ label: fmtShort(m.date), y: m.weight })), { color: 'var(--green)' })}
        <button class="btn" style="--c:var(--text)" data-act="measForm">+ Registrera vikt och midja</button></section>
      <section class="card"><h3>Midjemått (cm)</h3>${lineChart(meas.filter(m => m.waist != null).map(m => ({ label: fmtShort(m.date), y: m.waist })), { color: 'var(--blue)' })}</section>
      <section class="card"><h3>Kettlebellrundor per pass</h3>${barChart(str.map(e => ({ label: 'D' + e.day, value: e.rounds || 0 })), { color: 'var(--purple)', fmt: v => v })}</section>
      <section class="card"><h3>Genomförda pass per vecka</h3>${barChart(wk.map(w => ({ label: w.label, value: w.pass })), { color: 'var(--green)', fmt: v => v })}</section>
      <section class="card"><h3>Löpdistans per vecka (km)</h3>${barChart(wk.map(w => ({ label: w.label, value: Math.round(w.km * 10) / 10 })), { color: 'var(--orange)' })}</section>
      <section class="card"><h3>Löptempo (min/km)</h3>${lineChart(runs.map(e => ({ label: 'D' + e.day, y: e.timeSec / e.km })), { color: 'var(--orange)', fmt: v => mmss(v) })}
        <p class="note">Lägre är snabbare.</p></section>
      <section class="card"><h3>Träningstid per vecka (min)</h3>${barChart(wk.map(w => ({ label: w.label, value: Math.round(w.min) })), { color: 'var(--blue)', fmt: v => v })}</section>`;
  } else {
    html += `<section class="card"><h3>Kroppsvikt (kg)</h3>${lineChart(meas.filter(m => m.weight != null).map(m => ({ label: fmtShort(m.date), y: m.weight })), { color: 'var(--green)' })}
      <button class="btn" style="--c:var(--text)" data-act="measForm">+ Registrera vikt och midja</button></section>`;
  }
  if (meas.length) {
    html += `<section class="card"><h3>Mätningar</h3>${[...meas].reverse().slice(0, 12).map(m => `<div class="meas"><span>${fmtDate(m.date)}</span><span>${m.weight != null ? fmtN(m.weight) + ' kg' : ''}${m.weight != null && m.waist != null ? ' · ' : ''}${m.waist != null ? fmtN(m.waist) + ' cm' : ''}</span><button data-act="delMeas" data-id="${m.id}" aria-label="Ta bort">×</button></div>`).join('')}</section>`;
  }
  // Historik över alla perioder
  const hist = db.periods.flatMap(q => doneEntries(q).map(e => ({ ...e, pid: q.id, pname: q.name, date: e.date || dateOf(q, e.day) })))
    .sort((a, b) => b.date.localeCompare(a.date) || b.day - a.day);
  html += `<section class="card"><h3>Historik</h3>${hist.length ? `<ul class="hist">${hist.map(e => {
    const l = entryLine(e);
    return `<li data-act="openDay" data-day="${e.day}" data-pid="${e.pid}" class="${typeClass(e.type)}"><span class="dot"></span>
      <div class="m"><div>${esc(l.s1)}</div><div>${esc(l.s2 || (e.type !== 'run' && e.exercises ? e.exercises.map(x => x.name).join(', ') : ''))}</div></div>
      <div class="d">${fmtDate(e.date)}<br>Dag ${e.day}${db.periods.length > 1 ? ' · ' + esc(e.pname) : ''}</div></li>`;
  }).join('')}</ul>` : '<p class="empty">Inga pass än.</p>'}</section>`;
  return html;
}

/* ---------- Vy: Inställningar ---------- */
function tplEditor(k) {
  const list = drafts[k] || (drafts[k] = clone(db.templates[k]));
  return `<section class="card" id="tpl-${k}"><h3>${TYPES[k].label} – ${TYPES[k].sub}</h3>
    ${list.map((x, i) => `<div class="tplrow">
      <input data-tpl="${k}" data-i="${i}" data-f="name" value="${esc(x.name)}" placeholder="Övning">
      <input class="reps" data-tpl="${k}" data-i="${i}" data-f="reps" value="${esc(x.reps)}" placeholder="Reps">
      <button class="icon" data-act="tplUp" data-k="${k}" data-i="${i}" aria-label="Flytta upp">↑</button>
      <button class="icon" data-act="tplDel" data-k="${k}" data-i="${i}" aria-label="Ta bort">×</button></div>`).join('')}
    <div class="row"><button class="btn2" data-act="tplAdd" data-k="${k}">+ Övning</button><button class="btn2" data-act="tplReset" data-k="${k}">Standard</button></div>
    <button class="btn" style="--c:${k === 'A' ? 'var(--blue)' : 'var(--purple)'}" data-act="tplSave" data-k="${k}">Spara ${TYPES[k].label}</button>
    <p class="note">Gäller kommande pass. Sparad historik ändras inte.</p></section>`;
}
function viewInstallningar() {
  const p = active();
  return `<h2>Inställningar</h2>
    ${tplEditor('A')}${tplEditor('B')}
    <section class="card"><h3>Signaler</h3>
      <label class="switch"><span>Ljud</span><input type="checkbox" data-setting="sound" ${db.settings.sound ? 'checked' : ''}></label>
      <label class="switch"><span>Vibration <small class="muted">(om enheten stöder det)</small></span><input type="checkbox" data-setting="vibrate" ${db.settings.vibrate ? 'checked' : ''}></label>
      <div class="row"><button class="btn2" data-act="testSignal">Testa signal</button></div>
      <p class="note">På iPhone hörs inget ljud när ringljudet är avstängt med sidoreglaget.</p></section>
    <section class="card"><h3>Period</h3>
      ${p ? `<label class="lbl">Startdatum för ${esc(p.name)}</label>
        <div class="row" style="margin-top:0"><input type="date" id="pStart" value="${p.startDate}"><button class="btn2" style="flex:none" data-act="saveStart">Spara</button></div>
        <p class="note">Registrerade pass följer dagnumret om du flyttar starten.</p>` : ''}
      ${db.periods.map(q => {
        const T = totals(q);
        return `<div class="period"><div>${esc(q.name)}${q.id === db.activePeriodId ? '<span class="tag">AKTIV</span>' : ''}<small>Start ${fmtDate(q.startDate)} · ${T.strength + T.runs} pass · ${fmtN(T.km, 1)} km</small></div>
          <div style="display:flex;gap:6px">${q.id !== db.activePeriodId ? `<button class="btn2" data-act="activate" data-pid="${q.id}">Aktivera</button>` : ''}<button class="btn2" data-act="showCal" data-pid="${q.id}">Kalender</button></div></div>`;
      }).join('')}
      <button class="btn" style="--c:var(--text)" data-act="newPeriod">Starta ny period</button>
      <p class="note">Tidigare perioder och all historik sparas.</p></section>
    <section class="card"><h3>Säkerhetskopia</h3>
      <div class="row" style="margin-top:0"><button class="btn2" data-act="export">Exportera JSON</button><button class="btn2" data-act="import">Importera JSON</button></div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
      <p class="note">All data ligger bara på den här enheten. Exportera då och då.</p></section>
    <section class="card"><h3>Lägg till på hemskärmen</h3>
      <p class="muted" style="margin:0">Öppna sidan i Safari, tryck på Dela och välj ”Lägg till på hemskärmen”. Appen fungerar sedan utan nät.</p></section>
    <p class="note" style="text-align:center">HYBRID 84 · Ett pass i taget.</p>`;
}

const VIEWS = { idag: viewIdag, kalender: viewKalender, statistik: viewStatistik, installningar: viewInstallningar };

/* ---------- Ark: dag, formulär, mått ---------- */
function openDay(pid, day) {
  const p = getP(pid);
  const pl = plan(p, Math.max(horizon(p), day));
  const x = pl[day - 1];
  const e = x.entry;
  const t = dayOf(p);
  const chosen = e?.status === 'done' ? e.type : (e?.type || x.planned);
  let html = `<h2>Dag ${day}</h2><p class="muted" style="margin:0">${fmtDate(x.date)} · vecka ${weekOf(day)} · planerat: ${TYPES[x.planned].label}</p>`;
  if (e) html += summaryBox(e);
  if (e?.status === 'done' && e.type !== 'run' && e.exercises) html += `<label class="lbl">Övningar det här passet</label>` + exList(e.exercises);
  if (day <= t) {
    if (e?.status === 'done') {
      html += `<button class="btn" style="--c:var(--text)" data-act="logForm" data-pid="${p.id}" data-day="${day}" data-type="${e.type}">Redigera passet</button>`;
      if (x.extras.length) html += `<label class="lbl">Extra pass samma dag</label>` + extrasHtml(p, day, x.extras, true);
      html += `<button class="btn2" style="width:100%;margin-top:10px" data-act="addExtra" data-pid="${p.id}" data-day="${day}">+ Lägg till pass</button>`;
    } else {
      html += `<label class="lbl">Pass</label>${typeChips(chosen)}
        <button class="btn" style="--c:var(--green)" data-act="logChosen" data-pid="${p.id}" data-day="${day}">Markera som genomförd</button>`;
    }
  }
  html += `<div class="row">
    ${e?.status !== 'rest' ? `<button class="btn2" data-act="setStatus" data-pid="${p.id}" data-day="${day}" data-status="rest">Vilodag</button>` : ''}
    ${day <= t && e?.status !== 'skipped' ? `<button class="btn2" data-act="setStatus" data-pid="${p.id}" data-day="${day}" data-status="skipped">Ej genomförd</button>` : ''}
    ${e ? `<button class="btn2 danger" data-act="clearDay" data-pid="${p.id}" data-day="${day}">Rensa</button>` : ''}
  </div>`;
  if (day > t) html += `<p class="note">Framtida dagar kan bara planeras som vila. Kommande pass flyttas fram automatiskt.</p>`;
  sheet(html);
}

function strengthFields(v, showTime) {
  return `<label class="lbl">Rundor</label>${stepper('rounds', v.rounds ?? 0)}
    ${showTime ? `<label class="lbl">Tid (minuter)</label><input id="fTime" inputmode="numeric" value="${Math.round((v.durationSec ?? WORK_SEC) / 60)}">` : ''}
    <label class="lbl">Upplevd ansträngning (1–10)</label>${rpeChips(v.rpe)}
    <label class="lbl">Kommentar</label><textarea id="fComment" rows="2" placeholder="Hur kändes det?">${esc(v.comment || '')}</textarea>`;
}
function readStrength(root) {
  const time = $('#fTime', root);
  const r = {
    rounds: +$('[data-name=rounds] output', root).textContent,
    rpe: num(readChips(root, '.rpe')),
    comment: $('#fComment', root).value.trim(),
  };
  if (time) r.durationSec = Math.round((num(time.value) ?? 20) * 60);
  return r;
}

function logForm(pid, day, type, x) {
  const p = getP(pid);
  const ex = getEntry(p, day, x);
  const prev = ex?.status === 'done' && ex.type === type ? ex : null;
  let html = `<h2>${TYPES[type].label}${x != null && x !== '' ? ' <span class="muted">· extra</span>' : ''}</h2><p class="muted" style="margin:0">Dag ${day} · ${fmtDate(dateOf(p, day))}</p>`;
  if (type === 'run') {
    const sec = prev?.timeSec ?? null;
    const kind = prev?.kind || 'easy';
    html += `<label class="lbl">Typ av löpning</label><div class="chips kind" data-req="1">${Object.entries(RUN_KINDS).map(([k, v]) => `<button type="button" data-val="${k}" class="${k === kind ? 'on' : ''}">${v}</button>`).join('')}</div>
      <div class="grid2"><div><label class="lbl">Distans (km)</label><input id="rKm" inputmode="decimal" placeholder="5,0" value="${prev?.km != null ? fmtN(prev.km, 2) : ''}"></div>
      <div><label class="lbl">Snittpuls</label><input id="rHr" inputmode="numeric" placeholder="bpm" value="${prev?.hr ?? ''}"></div></div>
      <label class="lbl">Tid</label><div class="grid2"><input id="rMin" inputmode="numeric" placeholder="min" value="${sec != null ? Math.floor(sec / 60) : ''}"><input id="rSec" inputmode="numeric" placeholder="sek" value="${sec != null ? sec % 60 : ''}"></div>
      <div class="pace">Tempo <b id="rPace">–</b> /km</div>
      <label class="lbl">Upplevd ansträngning (1–10)</label>${rpeChips(prev?.rpe)}
      <label class="lbl">Kommentar</label><textarea id="fComment" rows="2" placeholder="Hur kändes det?">${esc(prev?.comment || '')}</textarea>`;
  } else {
    html += strengthFields(prev || { rounds: 4 }, true);
  }
  html += `<button class="btn big" style="--c:var(--green)" data-act="saveLog" data-pid="${p.id}" data-day="${day}" data-type="${type}" data-x="${x ?? ''}">SPARA</button>`;
  const s = sheet(html);
  if (type === 'run') {
    const upd = () => {
      const km = num($('#rKm', s).value), t = (num($('#rMin', s).value) || 0) * 60 + (num($('#rSec', s).value) || 0);
      $('#rPace', s).textContent = paceStr(km, t);
    };
    s.addEventListener('input', upd);
    upd();
  }
}
function saveLog(el) {
  const s = el.closest('.sheet');
  const p = getP(el.dataset.pid);
  const day = +el.dataset.day, type = el.dataset.type;
  const x = el.dataset.x;
  const prev = getEntry(p, day, x);
  let entry;
  if (type === 'run') {
    const km = num($('#rKm', s).value);
    if (!km || km <= 0) { toast('Ange distans'); return; }
    const timeSec = Math.round((num($('#rMin', s).value) || 0) * 60 + (num($('#rSec', s).value) || 0));
    entry = { status: 'done', type, kind: readChips(s, '.kind') || 'easy', km, timeSec: timeSec || null, hr: num($('#rHr', s).value), rpe: num(readChips(s, '.rpe')), comment: $('#fComment', s).value.trim() };
  } else {
    entry = { status: 'done', type, ...readStrength(s), exercises: prev?.status === 'done' && prev.type === type && prev.exercises ? prev.exercises : clone(db.templates[type]) };
  }
  putEntry(p, day, x, { ...entry, date: dateOf(p, day), savedAt: Date.now() });
  save(); closeSheet(); render();
  toast('Sparat');
}
function setStatus(pid, day, status) {
  const p = getP(pid);
  const planned = plan(p, Math.max(horizon(p), day))[day - 1].planned;
  p.days[day] = { status, type: status === 'skipped' ? planned : undefined, date: dateOf(p, day), savedAt: Date.now() };
  save(); closeSheet(); render();
  toast(status === 'rest' ? 'Vilodag – nästa pass flyttas fram' : 'Markerat som ej genomfört');
}

function measForm() {
  const last = sortedMeas().slice(-1)[0];
  sheet(`<h2>Vikt och midja</h2>
    <label class="lbl">Datum</label><input type="date" id="mDate" value="${today()}">
    <div class="grid2"><div><label class="lbl">Vikt (kg)</label><input id="mW" inputmode="decimal" placeholder="${last?.weight != null ? fmtN(last.weight) : '95,0'}"></div>
    <div><label class="lbl">Midja (cm)</label><input id="mM" inputmode="decimal" placeholder="${last?.waist != null ? fmtN(last.waist) : 'cm'}"></div></div>
    <button class="btn big" style="--c:var(--green)" data-act="saveMeas">SPARA</button>`);
}
function checkinForm(w) {
  const p = active();
  const c = p.checkins[w] || {};
  sheet(`<h2>Avstämning vecka ${w}</h2><p class="muted" style="margin:0">Dag ${w * 7} · ${fmtDate(dateOf(p, w * 7))}</p>
    <div class="grid2"><div><label class="lbl">Vikt (kg)</label><input id="mW" inputmode="decimal" value="${c.weight != null ? fmtN(c.weight) : ''}"></div>
    <div><label class="lbl">Midja (cm)</label><input id="mM" inputmode="decimal" value="${c.waist != null ? fmtN(c.waist) : ''}"></div></div>
    <label class="lbl">Hur går det? Vad justerar du?</label><textarea id="cNote" rows="3">${esc(c.note || '')}</textarea>
    <button class="btn big" style="--c:var(--green)" data-act="saveCheckin" data-w="${w}">SPARA AVSTÄMNING</button>`);
}

/* ---------- Träningsläge ---------- */
let W = (() => { try { return JSON.parse(localStorage.getItem(WKEY)); } catch { return null; } })();
let audioCtx = null, tickTimer = null, wakeLock = null;
const saveW = () => (W ? localStorage.setItem(WKEY, JSON.stringify(W)) : localStorage.removeItem(WKEY));

function ensureAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* inget ljud */ }
}
function beep(seq) {
  if (!db.settings.sound || !audioCtx) return;
  let t = audioCtx.currentTime + 0.03;
  for (const [f, ms, gap = 90] of seq) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'square'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + ms / 1000 + 0.02);
    t += (ms + gap) / 1000;
  }
}
const buzz = p => { if (db.settings.vibrate && navigator.vibrate) try { navigator.vibrate(p); } catch { /* */ } };
const sigTap = () => { beep([[1000, 70]]); buzz(40); };
const sigRestEnd = () => { beep([[880, 160], [880, 160], [1320, 380]]); buzz([200, 100, 200]); };
const sigDone = () => { beep([[660, 220], [880, 220], [1100, 220], [1320, 800]]); buzz([400, 150, 400, 150, 700]); };

async function wake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* stöds inte */ }
}

const wNow = () => W.pausedAt ?? Date.now();
const wElapsed = () => wNow() - W.startedAt - W.pausedMs;
const wRemaining = () => Math.max(0, WORK_SEC * 1000 - wElapsed());
const wRest = () => (W.restEndsAt ? Math.max(0, W.restEndsAt - wNow()) : 0);

function startWorkout(type, day, extra = false) {
  ensureAudio();
  const p = active();
  W = { periodId: p.id, day, type, extra, exercises: clone(db.templates[type]), phase: 'ready' };
  saveW();
  renderW();
}
function renderW() {
  const box = $('#workout');
  if (!W) { box.hidden = true; box.innerHTML = ''; stopTick(); wake(false); return; }
  box.hidden = false;
  const ty = TYPES[W.type];
  const top = `<div class="w-top"><span class="pill ${typeClass(W.type)}">${ty.label.toUpperCase()}</span><span class="state" id="wState"></span></div>`;
  if (W.phase === 'ready') {
    box.className = '';
    box.innerHTML = `<div class="wrap">${top}
      <div class="w-hero"><div class="w-label">20 MINUTER</div><div class="w-big">20:00</div><div class="w-sub">Börja med en kort uppvärmning, 2–3 minuter.</div></div>
      <div class="w-ex">${exList(W.exercises)}</div>
      <p class="note">Alla övningar i en runda, vila 60 s, upprepa. Vilan ingår i tiden. Teknik före antal rundor. Hoppa över halos och uppercuts om vikten är för tung.</p>
      <div class="w-actions"><button class="btn big" data-act="wStart">STARTA</button>
      <div class="row"><button class="btn2" data-act="wCancel">Avbryt</button></div></div></div>`;
    return;
  }
  if (W.phase === 'done') {
    box.className = '';
    stopTick(); wake(false);
    box.innerHTML = `<div class="wrap">${top}
      <div class="w-hero"><div class="w-label" style="color:var(--green)">KLART</div><div class="w-big">${W.rounds}</div><div class="w-sub">rundor · ${mmss(W.durationSec)}</div></div>
      <div class="sheet" style="border-radius:20px;border:1px solid var(--line);padding-top:4px">${strengthFields({ rounds: W.rounds }, false)}
      <button class="btn big" style="--c:var(--green)" data-act="wSave">SPARA PASSET</button></div>
      <div class="row"><button class="link" data-act="wDiscard">Kasta passet</button></div></div>`;
    return;
  }
  box.innerHTML = `<div class="wrap">${top}
    <div class="w-hero"><div class="w-label" id="wLabel"></div><div class="w-big" id="wBig"></div><div class="w-sub" id="wSub"></div></div>
    <div class="w-rounds"><b id="wRounds">0</b><small>rundor klara</small></div>
    <div class="w-ex">${exList(W.exercises)}</div>
    <div class="w-actions">
      <button class="btn big" id="wMain" data-act="wRound">RUNDA KLAR</button>
      <div class="row"><button class="btn2" id="wPause" data-act="wPause">Paus</button><button class="btn2" data-act="wEnd">Avsluta</button></div>
    </div></div>`;
  updateW();
  startTick();
  wake(true);
}
function updateW() {
  if (!W || W.phase !== 'running' || !$('#wBig')) return;
  const box = $('#workout');
  const resting = !!W.restEndsAt;
  const paused = W.pausedAt != null;
  box.classList.toggle('rest', resting);
  box.classList.toggle('paused', paused);
  const remain = wRemaining() / 1000;
  if (resting) {
    $('#wLabel').textContent = 'VILA';
    $('#wBig').textContent = mmss(Math.ceil(wRest() / 1000));
    $('#wSub').textContent = `Totalt kvar ${mmss(Math.ceil(remain))}`;
    $('#wMain').textContent = 'HOPPA ÖVER VILAN';
    $('#wMain').dataset.act = 'wSkipRest';
  } else {
    $('#wLabel').textContent = 'KVAR';
    $('#wBig').textContent = mmss(Math.ceil(remain));
    $('#wSub').textContent = `Runda ${W.rounds + 1} pågår`;
    $('#wMain').textContent = 'RUNDA KLAR';
    $('#wMain').dataset.act = 'wRound';
  }
  $('#wMain').disabled = paused;
  $('#wRounds').textContent = W.rounds;
  $('#wPause').textContent = paused ? 'Fortsätt' : 'Paus';
  $('#wState').textContent = paused ? 'Pausad' : resting ? 'Vila' : 'Pågår';
}
function tick() {
  if (!W || W.phase !== 'running') return;
  if (W.pausedAt == null) {
    if (W.restEndsAt && wRest() <= 0) {
      const late = Date.now() - W.restEndsAt;
      W.restEndsAt = null; saveW();
      if (late < 5000) sigRestEnd();
    }
    if (wRemaining() <= 0) { finishW(true); return; }
  }
  updateW();
}
function startTick() { if (!tickTimer) tickTimer = setInterval(tick, 200); }
function stopTick() { clearInterval(tickTimer); tickTimer = null; }
function finishW(auto) {
  W.durationSec = Math.round(Math.min(WORK_SEC * 1000, wElapsed()) / 1000);
  W.phase = 'done';
  W.restEndsAt = null;
  saveW();
  if (auto) sigDone();
  renderW();
}

/* ---------- Händelser ---------- */
const ACTS = {
  tab: el => { tab = el.dataset.tab; if (tab !== 'kalender') calPid = null; render(); window.scrollTo(0, 0); },
  startPeriod: () => {
    const sd = $('#startDate')?.value || today();
    const p = { id: uid(), name: `Period ${db.periods.length + 1}`, startDate: sd, createdAt: Date.now(), days: {}, checkins: {}, shifts: {} };
    shiftTo(p, 1, readChips(document, '#firstType') || 'A');
    db.periods.push(p); db.activePeriodId = p.id; save(); render();
    navigator.storage?.persist?.();
  },
  switchType: el => {
    const p = active(), day = +el.dataset.day;
    const cur = plan(p, Math.max(horizon(p), day))[day - 1].planned;
    sheet(`<h2>Byt pass</h2><p class="muted" style="margin:0">Dag ${day}. Cykeln fortsätter därifrån.</p>
      <label class="lbl">Pass</label>${typeChips(cur)}
      <button class="btn big" data-act="saveSwitch" data-day="${day}">BYT</button>`);
  },
  saveSwitch: el => {
    const p = active(), day = +el.dataset.day;
    shiftTo(p, day, readChips(el.closest('.sheet'), '.types'));
    save(); closeSheet(); render();
  },
  newPeriod: () => {
    if (!confirm('Starta en ny period från idag? Den nuvarande sparas i historiken.')) return;
    const p = { id: uid(), name: `Period ${db.periods.length + 1}`, startDate: today(), createdAt: Date.now(), days: {}, checkins: {}, shifts: {} };
    db.periods.push(p); db.activePeriodId = p.id; save();
    tab = 'idag'; render(); toast('Ny period startad');
  },
  activate: el => { db.activePeriodId = el.dataset.pid; save(); render(); toast('Period aktiverad'); },
  showCal: el => { calPid = el.dataset.pid; tab = 'kalender'; render(); window.scrollTo(0, 0); },
  saveStart: () => { const v = $('#pStart').value; if (!v) return; active().startDate = v; save(); render(); toast('Startdatum sparat'); },
  openDay: el => openDay(el.dataset.pid, +el.dataset.day),
  logForm: el => logForm(el.dataset.pid, +el.dataset.day, el.dataset.type, el.dataset.x),
  logChosen: el => logForm(el.dataset.pid, +el.dataset.day, readChips(el.closest('.sheet'), '.types')),
  addExtra: el => {
    const p = getP(el.dataset.pid), day = +el.dataset.day;
    const next = plan(p, Math.max(horizon(p), day + 1))[day].planned; // nästa väntande pass i cykeln
    sheet(`<h2>Lägg till pass</h2><p class="muted" style="margin:0">Dag ${day} · ${fmtDate(dateOf(p, day))}. Räknas som ett pass i cykeln.</p>
      <label class="lbl">Pass</label>${typeChips(next)}
      <button class="btn big" data-act="extraGo" data-pid="${p.id}" data-day="${day}" data-mode="timer">STARTA MED TIMER</button>
      <button class="btn2" style="width:100%;margin-top:10px" data-act="extraGo" data-pid="${p.id}" data-day="${day}" data-mode="log">Registrera i efterhand</button>`);
    const upd = s => { const run = readChips(s, '.types') === 'run'; $('[data-mode=timer]', s).hidden = run; $('[data-mode=log]', s).textContent = run ? 'Registrera löprunda' : 'Registrera i efterhand'; };
    const s = $('.sheet');
    s.addEventListener('click', () => setTimeout(() => upd(s)));
    upd(s);
  },
  extraGo: el => {
    const type = readChips(el.closest('.sheet'), '.types');
    closeSheet();
    if (el.dataset.mode === 'timer' && type !== 'run') startWorkout(type, +el.dataset.day, true);
    else logForm(el.dataset.pid, +el.dataset.day, type, 'new');
  },
  delExtra: el => {
    if (!confirm('Ta bort extrapasset?')) return;
    const p = getP(el.dataset.pid), day = +el.dataset.day;
    p.extras[day].splice(+el.dataset.x, 1);
    if (!p.extras[day].length) delete p.extras[day];
    save(); closeSheet(); render(); toast('Borttaget');
  },
  saveLog,
  setStatus: el => setStatus(el.dataset.pid, +el.dataset.day, el.dataset.status),
  clearDay: el => { const p = getP(el.dataset.pid); delete p.days[+el.dataset.day]; delete p.extras?.[+el.dataset.day]; save(); closeSheet(); render(); toast('Rensat'); },
  measForm,
  saveMeas: () => {
    const w = num($('#mW').value), m = num($('#mM').value);
    if (w == null && m == null) { toast('Ange vikt eller midja'); return; }
    db.measurements.push({ id: uid(), date: $('#mDate').value || today(), weight: w, waist: m, at: Date.now() });
    save(); closeSheet(); render(); toast('Mått sparat');
  },
  delMeas: el => { if (!confirm('Ta bort mätningen?')) return; db.measurements = db.measurements.filter(m => m.id !== el.dataset.id); save(); render(); },
  checkin: el => checkinForm(+el.dataset.w),
  saveCheckin: el => {
    const p = active(), w = +el.dataset.w;
    const weight = num($('#mW').value), waist = num($('#mM').value);
    const prev = p.checkins[w];
    p.checkins[w] = { date: prev?.date || today(), weight, waist, note: $('#cNote').value.trim() };
    if (weight != null || waist != null) {
      db.measurements = db.measurements.filter(m => m.checkin !== `${p.id}:${w}`);
      db.measurements.push({ id: uid(), date: p.checkins[w].date, weight, waist, at: Date.now(), checkin: `${p.id}:${w}` });
    }
    save(); closeSheet(); render(); toast('Avstämning sparad');
  },
  tplAdd: el => { drafts[el.dataset.k].push({ name: '', reps: '' }); redrawTpl(el.dataset.k); },
  tplDel: el => { drafts[el.dataset.k].splice(+el.dataset.i, 1); redrawTpl(el.dataset.k); },
  tplUp: el => { const l = drafts[el.dataset.k], i = +el.dataset.i; if (i > 0) [l[i - 1], l[i]] = [l[i], l[i - 1]]; redrawTpl(el.dataset.k); },
  tplReset: el => { drafts[el.dataset.k] = clone(DEFAULT_TEMPLATES[el.dataset.k]); redrawTpl(el.dataset.k); },
  tplSave: el => {
    const k = el.dataset.k;
    const list = drafts[k].map(x => ({ name: x.name.trim(), reps: x.reps.trim() })).filter(x => x.name);
    if (!list.length) { toast('Minst en övning'); return; }
    db.templates[k] = list; drafts[k] = null; save(); redrawTpl(k); toast(`${TYPES[k].label} sparat`);
  },
  testSignal: () => { ensureAudio(); sigRestEnd(); },
  export: async () => {
    const json = JSON.stringify(db, null, 2);
    const name = `hybrid84-${today()}.json`;
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'HYBRID 84' }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  import: () => $('#importFile').click(),

  openWorkout: () => renderW(),
  startWorkout: el => startWorkout(el.dataset.type, +el.dataset.day),
  wStart: () => {
    ensureAudio(); sigTap();
    Object.assign(W, { phase: 'running', startedAt: Date.now(), pausedMs: 0, pausedAt: null, rounds: 0, restEndsAt: null });
    saveW(); renderW();
  },
  wCancel: () => { W = null; saveW(); renderW(); },
  wRound: () => {
    ensureAudio();
    if (W.pausedAt != null) return;
    W.rounds++;
    if (wRemaining() > 0) W.restEndsAt = Date.now() + REST_SEC * 1000;
    saveW(); sigTap(); updateW();
  },
  wSkipRest: () => { W.restEndsAt = null; saveW(); updateW(); },
  wPause: () => {
    ensureAudio();
    if (W.pausedAt == null) W.pausedAt = Date.now();
    else {
      const dt = Date.now() - W.pausedAt;
      W.pausedMs += dt;
      if (W.restEndsAt) W.restEndsAt += dt;
      W.pausedAt = null;
    }
    saveW(); updateW();
  },
  wEnd: () => { if (confirm('Avsluta passet nu?')) finishW(false); },
  wSave: () => {
    const box = $('#workout');
    const p = getP(W.periodId);
    const f = readStrength(box);
    putEntry(p, W.day, W.extra ? 'new' : null, { status: 'done', type: W.type, rounds: f.rounds, rpe: f.rpe, comment: f.comment, durationSec: W.durationSec, exercises: W.exercises, date: dateOf(p, W.day), savedAt: Date.now() });
    save(); W = null; saveW(); renderW(); render(); toast('Passet sparat');
  },
  wDiscard: () => { if (!confirm('Kasta passet utan att spara?')) return; W = null; saveW(); renderW(); render(); },
};
function redrawTpl(k) { const el = $('#tpl-' + k); if (el) el.outerHTML = tplEditor(k); }

document.addEventListener('click', e => {
  const chip = e.target.closest('.chips button');
  if (chip) {
    const g = chip.parentElement, was = chip.classList.contains('on');
    $$('button', g).forEach(b => b.classList.remove('on'));
    if (!was || g.dataset.req) chip.classList.add('on');
    return;
  }
  const st = e.target.closest('[data-step]');
  if (st) {
    const out = $('output', st.parentElement);
    out.textContent = Math.max(0, Math.min(99, +out.textContent + +st.dataset.step));
    return;
  }
  const el = e.target.closest('[data-act]');
  if (el && ACTS[el.dataset.act]) { e.preventDefault(); ACTS[el.dataset.act](el, e); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.tpl) drafts[t.dataset.tpl][+t.dataset.i][t.dataset.f] = t.value;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.setting) { db.settings[t.dataset.setting] = t.checked; save(); }
  if (t.matches('[data-calpid]')) { calPid = t.value; render(); }
  if (t.id === 'importFile' && t.files[0]) {
    t.files[0].text().then(txt => {
      let r;
      try { r = JSON.parse(txt); } catch { toast('Filen är inte giltig JSON'); return; }
      if (!r || !r.version || !Array.isArray(r.periods)) { toast('Filen är inte en HYBRID 84-export'); return; }
      if (!confirm('Ersätta all data på enheten med filens innehåll?')) return;
      db = normalize(r); save(); render(); toast('Data importerad');
    });
    t.value = '';
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    // Nytt datum kan ha passerat medan appen låg i bakgrunden.
    if (!$('.sheet-bg') && !W) render();
    if (W?.phase === 'running') { tick(); wake(true); }
  }
});

render();
if (W) renderW();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
