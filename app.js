'use strict';
/* HYBRID 84 – ett pass i taget.
   All data ligger lokalt i localStorage. Ingen server, ingen inloggning. */

const KEY = 'hybrid84-data';
const WKEY = 'hybrid84-workout';
const WORK_SEC = 20 * 60;
const REST_SEC = 60;
const CHECKIN_EVERY = 4; // avstämning var fjärde vecka
/* Push/Pull/Legs: A → Löp → B → Löp → C → Löp. Perioder som pågick före bytet följer den gamla
   cykeln (A → Löp → B → Löp) fram till dagen de uppdaterades (period.cycleV2From). */
const CYCLE = ['A', 'run', 'B', 'run', 'C', 'run'];
const CYCLE_V1 = ['A', 'run', 'B', 'run'];
const LEGACY_DAY = 100000; // period som helt följer den gamla cykeln
const STRENGTH = ['A', 'B', 'C'];
const TYPES = {
  A: { label: 'Pass A', sub: 'Bröst, axlar och triceps', short: 'A' },
  B: { label: 'Pass B', sub: 'Rygg, biceps och mage', short: 'B' },
  C: { label: 'Pass C', sub: 'Ben och säte', short: 'C' },
  run: { label: 'Löpning', sub: 'Lugnt, intervaller eller tempo', short: 'Löp' },
};
const RUN_KINDS = { easy: 'Lugnt', interval: 'Intervaller', tempo: 'Tempo' };
/* kg: startvikt, null = kroppsvikt */
const DEFAULT_TEMPLATES = {
  A: [
    { name: 'Floor press', reps: '8–12 per arm', kg: 20 },
    { name: 'Axelpress', reps: '6–10 per arm', kg: 16 },
    { name: 'Armhävningar', reps: '8–15', kg: null },
    { name: 'Liggande tricepsextension', reps: '8–12', kg: 16 },
  ],
  B: [
    { name: 'Enarmsrodd', reps: '10–15 per arm', kg: 20 },
    { name: 'Pullover', reps: '10–12', kg: 16 },
    { name: 'Bicepscurl', reps: '10–15', kg: 16 },
    { name: 'Side crunch', reps: '12 per sida', kg: 20 },
  ],
  C: [
    { name: 'Goblet squat', reps: '12–15', kg: 20 },
    { name: 'Bakåtutfall', reps: '8 per ben', kg: 16 },
    { name: 'Rumänska marklyft', reps: '12–15', kg: 20 },
    { name: 'Kettlebell swings', reps: '15', kg: 20 },
    { name: 'Enbens tåhävningar', reps: '12–15 per ben', kg: 16 },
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
    version: 2,
    templates: clone(DEFAULT_TEMPLATES),
    periods: [],
    activePeriodId: null,
    measurements: [],
    settings: { sound: true, vibrate: true },
  };
}
function normalize(r) {
  const d = defaults();
  // Version 1 → 2 (Push/Pull/Legs): nya mallar, gamla sparas i templatesV1. Den aktiva perioden
  // byter cykel från dagens datum; dagräkning och all historik behålls som den är.
  const v1 = (r.version || 1) < 2;
  return {
    ...d, ...r,
    version: 2,
    templates: v1 ? clone(DEFAULT_TEMPLATES) : { ...d.templates, ...(r.templates || {}) },
    templatesV1: v1 ? (r.templates || null) : (r.templatesV1 || null),
    settings: { ...d.settings, ...(r.settings || {}) },
    periods: (r.periods || []).map(p => ({
      days: {}, checkins: {}, shifts: {}, extras: {}, pins: {}, ...p,
      cycleV2From: p.cycleV2From ?? (!v1 ? 1 : p.id === r.activePeriodId ? Math.max(1, diffDays(p.startDate, today()) + 1) : LEGACY_DAY),
    })),
    coachSeen: r.coachSeen || [],
    measurements: r.measurements || [],
    coachNotes: r.coachNotes || [],
  };
}
function load() {
  try { const r = JSON.parse(localStorage.getItem(KEY)); if (r && r.version) return normalize(r); } catch (e) { /* tom */ }
  return defaults();
}
function save() { localStorage.setItem(KEY, JSON.stringify(db)); schedulePush(); }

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
  const from = p.cycleV2From ?? 1;
  let ptr = 0;
  const out = [];
  for (let d = 1; d <= len; d++) {
    const e = p.days[d] || null;
    if (isStreak(p)) {
      // Löpning varje dag: ingen cykel, varje dag är en löprunda. Kettlebell läggs till som extrapass.
      const state = e ? e.status : d >= t ? 'planned' : 'missed';
      out.push({ day: d, date: dateOf(p, d), planned: 'run', pos: 1, entry: e, extras: p.extras?.[d] || [], state, isToday: d === t, isFuture: d > t, coach: false, cyc: CYCLE });
      continue;
    }
    // Byte till nya cykeln: samma läge fortsätter (A→A, löp efter A→löp, B→B, löp efter B→löp, sedan C).
    if (d === from && d > 1) ptr %= 4;
    const cyc = d >= from ? CYCLE : CYCLE_V1;
    ptr += p.shifts?.[d] || 0; // "Byt pass": cykeln hoppar fram från den dagen
    // Coachlåst dag: cykeln hoppar fram till coachens pass (absolut, så det håller även om dagarna
    // innan blir vila). Gäller inte en dag där ett annat pass redan är genomfört.
    const pin = p.pins?.[d]?.type;
    let pinned = !!pin && cyc.includes(pin) && !(e?.status === 'done' && e.type !== pin);
    if (pinned) { let k = 0; while (cyc[(ptr + k) % cyc.length] !== pin) k++; ptr += k; }
    const pos = ptr % cyc.length;
    const planned = cyc[pos];
    let state;
    if (e) {
      state = e.status;
      if (e.status === 'done') {
        // Annat pass än planerat: ett styrkepass för cykeln vidare efter just det passet (inga dubbla
        // pass), löpning i stället för ett styrkepass låter styrkepasset vänta kvar till nästa dag.
        if (e.type !== planned && STRENGTH.includes(e.type) && cyc.includes(e.type)) { while (cyc[ptr % cyc.length] !== e.type) ptr++; ptr++; }
        else if (!(e.type === 'run' && planned !== 'run')) ptr++;
      }
    }
    else if (d >= t) { state = 'planned'; ptr++; }
    else state = 'missed';
    const extras = p.extras?.[d] || [];
    ptr += extras.length; // extra pass samma dag räknas som genomförda pass i cykeln
    out.push({ day: d, date: dateOf(p, d), planned, pos, entry: e, extras, state, isToday: d === t, isFuture: d > t, coach: pinned, cyc });
  }
  return out;
}
/* ---------- Upplägg ----------
   hybrid: Pass A → Löpning → Pass B → Löpning → Pass C → Löpning (standard).
   streak: löpning varje dag, streaken räknas; kettlebellpass som extrapass när man vill. */
const PROGRAMS = { hybrid: 'Hybrid (A, löp, B, löp, C, löp)', streak: 'Löpning varje dag' };
const isStreak = p => p?.program === 'streak';
const ranOn = (p, d) => (p.days[d]?.status === 'done' && p.days[d].type === 'run') || (p.extras?.[d] || []).some(x => x.status === 'done' && x.type === 'run');
function streakInfo(p) {
  const t = dayOf(p);
  let cur = 0;
  for (let d = ranOn(p, t) ? t : t - 1; d >= 1 && ranOn(p, d); d--) cur++;
  let best = 0, run = 0;
  for (let d = 1; d <= t; d++) { run = ranOn(p, d) ? run + 1 : 0; best = Math.max(best, run); }
  return { cur, best, today: ranOn(p, t) };
}
/* Runstreaks data: { "ÅÅÅÅ-MM-DD": { km, loggedAt } } under nyckeln runstreak.entries.v1.
   Läses direkt om appen ligger på samma adress och i samma webbläsare, annars från exportfilen. */
const RUNSTREAK_KEY = 'runstreak.entries.v1';
function runstreakLocal() {
  try {
    const r = JSON.parse(localStorage.getItem(RUNSTREAK_KEY));
    return r && typeof r === 'object' && Object.keys(r).some(k => /^\d{4}-\d{2}-\d{2}$/.test(k)) ? r : null;
  } catch { return null; }
}
/* Flyttar periodens start bakåt utan att registrerade pass byter datum. */
function moveStart(p, newStart) {
  const delta = diffDays(newStart, p.startDate);
  if (delta <= 0) return;
  const shift = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [String(+k + delta), v]));
  p.days = shift(p.days); p.extras = shift(p.extras); p.shifts = shift(p.shifts); p.pins = shift(p.pins); if (p.cycleV2From > 1 && p.cycleV2From < LEGACY_DAY) p.cycleV2From += delta;
  p.startDate = newStart;
}
/* Lägger in Runstreaks löprundor som genomförda lugna löppass. Dagar som redan har något rörs inte. */
function importRunstreak(p, entries) {
  const dates = Object.keys(entries).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && num(entries[k]?.km) > 0).sort();
  if (!dates.length) return 0;
  if (dates[0] < p.startDate) moveStart(p, dates[0]);
  let n = 0;
  for (const date of dates) {
    const day = diffDays(p.startDate, date) + 1;
    if (p.days[day]) continue;
    p.days[day] = { status: 'done', type: 'run', kind: 'easy', km: num(entries[date].km), timeSec: null, hr: null, rpe: null, comment: '', date, source: 'runstreak', savedAt: Date.now() };
    n++;
  }
  return n;
}
/* Gör så att dagen får passet `type`: cykeln hoppar fram till närmaste sådant pass. */
function shiftTo(p, day, type) {
  const { planned, pos, cyc } = plan(p, Math.max(horizon(p), day))[day - 1];
  if (planned === type || !cyc.includes(type)) return;
  let k = 1;
  while (cyc[(pos + k) % cyc.length] !== type) k++;
  p.shifts = p.shifts || {};
  p.shifts[day] = ((p.shifts[day] || 0) + k) % cyc.length;
}
/* ---------- Övningar ----------
   Mallens övning: { name, reps (målintervall), kg (startvikt, null = kroppsvikt) }.
   I ett sparat pass (tpl: 2) är kg den vikt som faktiskt användes och done reps per runda.
   Äldre pass saknar kg och behåller sina ursprungliga övningar. */
const kgTxt = kg => (kg == null ? 'Kroppsvikt' : `${fmtN(kg)} kg`);
const repNums = s => (String(s || '').match(/\d+/g) || []).map(Number);
/* Alla loggade övningar i nya strukturen, äldst först: { date, type, name, kg, done } */
function exHistory() {
  return db.periods.flatMap(q => doneEntries(q).filter(e => e.tpl === 2 && e.exercises)
    .flatMap(e => e.exercises.map(x => ({ date: e.date || dateOf(q, e.day), type: e.type, name: x.name, kg: x.kg ?? null, done: x.done ?? null }))))
    .sort((a, b) => a.date.localeCompare(b.date));
}
const sameEx = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const lastEx = name => exHistory().filter(h => sameEx(h.name, name) && h.done != null).slice(-1)[0] || null;
/* Övningarna för ett pass: coachens för den dagen om det finns, annars mallen. */
function workoutExercises(p, day, type) {
  const pin = p?.pins?.[day];
  return clone(pin?.type === type && pin.exercises?.length ? pin.exercises : db.templates[type] || []);
}
/* Förifyllt i loggen: planerad vikt, och förra gångens reps om vikten är densamma (annars nedre gränsen). */
const prefillEx = list => list.map(x => {
  if (x.done != null) return x;
  const last = lastEx(x.name);
  return { ...x, done: last && (last.kg ?? null) === (x.kg ?? null) ? last.done : repNums(x.reps)[0] ?? null };
});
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
const drafts = { A: null, B: null, C: null };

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
const typeChips = v => `<div class="chips types" data-req="1">${['A', 'B', 'C', 'run'].map(k => `<button type="button" data-val="${k}" class="${v === k ? 'on' : ''}">${TYPES[k].label}</button>`).join('')}</div>`;
const readChips = (root, sel) => { const b = $(sel + ' button.on', root); return b ? b.dataset.val : null; };
/* Planerat: "8–12 per arm · 20 kg". Genomfört: "20 kg × 12". Äldre pass: bara reps. */
const exRight = x => x.done != null ? `${kgTxt(x.kg)} × ${x.done}` : `${x.reps || ''}${x.kg !== undefined ? `${x.reps ? ' · ' : ''}${kgTxt(x.kg)}` : ''}`;
const exList = list => `<ul class="exlist">${list.map(x => `<li><span>${esc(x.name)}</span><span>${esc(exRight(x))}</span></li>`).join('')}</ul>`;
const typeClass = t => 'c-' + (t === 'run' ? 'run' : t === 'B' ? 'b' : t === 'C' ? 'c' : 'a');
/* Vikt och reps per övning när passet loggas. */
const exFields = list => `<label class="lbl">Vikt och reps per runda</label><div class="exlog">${list.map((x, i) => `<div class="exrow">
    <span>${esc(x.name)}<small>${esc(x.reps || '')}</small></span>
    <input data-exi="${i}" data-f="kg" inputmode="decimal" placeholder="kv" aria-label="Vikt kg" value="${x.kg != null ? fmtN(x.kg) : ''}"><em>kg</em>
    <input data-exi="${i}" data-f="done" inputmode="numeric" placeholder="reps" aria-label="Reps" value="${x.done ?? ''}"></div>`).join('')}</div>
  <p class="note">Tom vikt = kroppsvikt. Reps = det du oftast klarade per runda.</p>`;
const readEx = (root, list) => list.map((x, i) => ({
  name: x.name, reps: x.reps,
  kg: num($(`[data-exi="${i}"][data-f=kg]`, root)?.value),
  done: num($(`[data-exi="${i}"][data-f=done]`, root)?.value),
}));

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
    const rs = runstreakLocal();
    const rsDates = rs ? Object.keys(rs).filter(k => num(rs[k]?.km) > 0).sort() : [];
    const prog = rsDates.length ? 'streak' : 'hybrid';
    return BRAND + `<section class="card welcome">
      <div class="big84">84</div>
      <label class="lbl">Upplägg</label>
      <div class="chips" data-req="1" id="program">${Object.entries(PROGRAMS).map(([k, v]) => `<button type="button" data-val="${k}" class="${k === prog ? 'on' : ''}">${v}</button>`).join('')}</div>
      <div data-prog="hybrid" ${prog === 'hybrid' ? '' : 'hidden'}>
        <p class="muted">Kettlebell 16 och 20 kg, 20 minuter. Löpning däremellan.</p>
        <div class="cycle"><span class="pill c-a">A</span><span class="pill c-run">LÖP</span><span class="pill c-b">B</span><span class="pill c-run">LÖP</span><span class="pill c-c">C</span><span class="pill c-run">LÖP</span></div>
        <label class="lbl">Första passet</label>
        <div class="chips types" data-req="1" id="firstType">${['A', 'run', 'B', 'C'].map(k => `<button type="button" data-val="${k}" class="${k === 'A' ? 'on' : ''}">${TYPES[k].label}</button>`).join('')}</div>
      </div>
      <div data-prog="streak" ${prog === 'streak' ? '' : 'hidden'}>
        <p class="muted">En löprunda varje dag. Kettlebellpass lägger du till när du vill.</p>
        ${rsDates.length ? `<label class="switch" style="text-align:left"><span>Ta med ${rsDates.length} löprundor från Runstreak (från ${fmtDate(rsDates[0])})</span><input type="checkbox" id="useRunstreak" checked></label>` : ''}
      </div>
      <label class="lbl">Startdatum</label>
      <input type="date" id="startDate" value="${today()}">
      <p class="note" data-prog="streak" ${prog === 'streak' && rsDates.length ? '' : 'hidden'}>Med Runstreak startar perioden på din första löprunda.</p>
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

  const streak = isStreak(p);
  const S = streak ? streakInfo(p) : null;
  let body;
  if (inProgress) {
    body = `<button class="btn big" data-act="openWorkout">FORTSÄTT PASSET</button>`;
  } else if (streak && !e) {
    body = `<button class="btn big" data-act="logForm" data-day="${d}" data-type="run">REGISTRERA LÖPRUNDA</button>
      ${extrasHtml(p, d, cur.extras)}
      <div class="row" style="justify-content:space-between"><button class="link" data-act="addExtra" data-pid="${p.id}" data-day="${d}">+ Kettlebellpass</button>
      <button class="link" data-act="setStatus" data-day="${d}" data-status="rest">Vilodag idag</button></div>`;
  } else if (e?.status === 'done') {
    body = `<div class="type" style="color:var(--green)">✓ Genomfört</div>${summaryBox(e)}${extrasHtml(p, d, cur.extras)}
      <div class="row"><button class="btn2" data-act="openDay" data-day="${d}">Ändra</button><button class="btn2" data-act="addExtra" data-pid="${p.id}" data-day="${d}">+ Lägg till pass</button></div>`;
  } else if (e) {
    body = summaryBox(e) + `<p class="note">${streak ? 'Streaken börjar om nästa gång du springer.' : `Nästa pass i cykeln väntar: ${TYPES[cur.planned].label}.`}</p>
      <div class="row"><button class="btn2" data-act="openDay" data-day="${d}">Ändra</button></div>`;
  } else if (type === 'run') {
    body = `<button class="btn big" data-act="logForm" data-day="${d}" data-type="run">REGISTRERA LÖPRUNDA</button>
      <div class="row" style="justify-content:space-between"><button class="link" data-act="switchType" data-day="${d}">Byt pass</button>
      <button class="link" data-act="setStatus" data-day="${d}" data-status="rest">Vilodag idag</button></div>`;
  } else {
    body = exList(workoutExercises(p, d, type)) + `<button class="btn big" data-act="startWorkout" data-day="${d}" data-type="${type}">STARTA ${TYPES[type].label.toUpperCase()}</button>
      <div class="row" style="justify-content:space-between"><button class="link" data-act="logForm" data-day="${d}" data-type="${type}">Logga utan timer</button>
      <button class="link" data-act="switchType" data-day="${d}">Byt pass</button>
      <button class="link" data-act="setStatus" data-day="${d}" data-status="rest">Vila</button></div>`;
  }
  const cls = e && e.status !== 'done' ? 'c-' + e.status : (e?.status === 'done' ? 'c-done' : typeClass(type));
  const next = pl[d];
  const runHint = type === 'run' ? '' : `<p class="sub">${TYPES[type].sub} · 20 min · vila 60 s</p>`;

  return BRAND + `
    <section class="card">
      ${streak ? `<div class="hero">
        <div class="day" style="${S.today ? 'color:var(--orange)' : ''}">${S.cur}<small>${S.cur === 1 ? 'dag i rad' : 'dagar i rad'}</small></div>
        <div class="week"><b>${S.today ? '✓ Idag' : 'Spring idag'}</b>${fmtDate(cur.date)}</div>
      </div>
      <p class="note" style="margin-top:8px">${S.today ? 'Streaken lever.' : S.cur ? `Spring idag så blir det ${S.cur + 1} dagar i rad.` : 'Spring idag för att starta en ny streak.'}${S.best > S.cur ? ` Längsta: ${S.best} dagar.` : ''}</p>` : `<div class="hero">
        <div class="day">${d}<small>dag</small></div>
        <div class="week"><b>Vecka ${weekOf(d)}</b>${fmtDate(cur.date)}</div>
      </div>
      <div class="bar"><i style="width:${adherence(p)}%"></i></div>`}
    </section>
    ${coachCard(p, type, e)}
    ${due ? `<div class="banner"><div><b>Avstämning vecka ${due}</b><br><span class="muted">Väg dig och mät midjan.</span></div><button data-act="checkin" data-w="${due}">Gör nu</button></div>` : ''}
    <section class="card today ${cls}">
      <div class="type">Idag</div>
      <div class="title">${e?.status === 'rest' ? 'Vila' : TYPES[type].label}</div>
      ${e?.status === 'rest' ? '<p class="sub">Återhämtning räknas också.</p>' : runHint}
      ${body}
    </section>
    ${streak ? `<div class="tiles">
      <div class="tile"><div class="v">${S.best}</div><div class="k">Längsta streak</div></div>
      <div class="tile"><div class="v">${T.runs}</div><div class="k">Löprundor</div></div>
      <div class="tile"><div class="v">${fmtN(T.km, 1)}<small>km</small></div><div class="k">Total löpdistans</div></div>
      <div class="tile"><div class="v">${T.strength}</div><div class="k">Kettlebellpass</div></div>
    </div>` : `<div class="tiles">
      <div class="tile"><div class="v">${T.strength}</div><div class="k">Styrkepass</div></div>
      <div class="tile"><div class="v">${T.runs}</div><div class="k">Löppass</div></div>
      <div class="tile"><div class="v">${fmtN(T.km, 1)}<small>km</small></div><div class="k">Total löpdistans</div></div>
      <div class="tile"><div class="v">${adherence(p)}<small>%</small></div><div class="k">Följsamhet</div></div>
    </div>`}
    ${next && !streak ? `<p class="note" style="text-align:center">Imorgon: ${next.entry?.status === 'rest' ? 'Vila' : TYPES[next.planned].label}${next.coach && !next.entry ? ' (coachens förslag)' : ''}</p>` : ''}`;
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
      if (x.coach && x.state === 'planned') cls += ' coach';
      grid += `<button class="cell ${cls}" data-act="openDay" data-day="${x.day}" data-pid="${p.id}"><b>${x.day}</b><span>${lab}</span></button>`;
    }
  }
  const sel = db.periods.length > 1
    ? `<select data-calpid>${db.periods.map(q => `<option value="${q.id}" ${q.id === p.id ? 'selected' : ''}>${esc(q.name)}</option>`).join('')}</select>` : '';
  return `<div class="calhead"><h2>Kalender</h2>${sel}</div>
    <div class="legend"><span><i style="background:var(--blue)"></i>Pass A</span><span><i style="background:var(--purple)"></i>Pass B</span><span><i style="background:var(--teal)"></i>Pass C</span><span><i style="background:var(--orange)"></i>Löpning</span><span><i style="background:var(--green)"></i>Genomfört</span><span><i style="background:var(--grey)"></i>Vila</span><span><i style="border:1.5px solid var(--red)"></i>Ej genomfört</span>${pl.some(x => x.coach && x.state === 'planned') ? '<span><i class="coachdot"></i>Coachens förslag</span>' : ''}</div>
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
/* Progression per övning: senaste vikt × reps, förändring sedan första passet och en kurva. */
let exSel = null;
function progressionHtml() {
  const hist = exHistory().filter(h => h.done != null);
  if (!hist.length) return `<section class="card"><h3>Progression per övning</h3><p class="empty">Logga vikt och reps i ett styrkepass så syns utvecklingen här.</p></section>`;
  const names = [];
  for (const h of hist) if (!names.some(n => sameEx(n, h.name))) names.push(h.name);
  const order = STRENGTH.flatMap(k => db.templates[k].map(x => x.name));
  names.sort((a, b) => ((order.findIndex(n => sameEx(n, a)) + 1) || 99) - ((order.findIndex(n => sameEx(n, b)) + 1) || 99));
  const vol = h => (h.kg != null ? h.kg * h.done : h.done);
  const rows = names.map(n => {
    const l = hist.filter(h => sameEx(h.name, n));
    const a = l[0], z = l[l.length - 1];
    let ch = '';
    if (l.length > 1) {
      const bits = [];
      if ((z.kg ?? 0) !== (a.kg ?? 0)) bits.push(`${signed((z.kg ?? 0) - (a.kg ?? 0))} kg`);
      if (z.done !== a.done) bits.push(`${signed(z.done - a.done, 0)} reps`);
      ch = bits.length ? bits.join(', ') : 'oförändrat';
    }
    return `<div class="meas"><span>${esc(n)}<small class="muted"> · ${l.length} pass</small></span><span>${esc(kgTxt(z.kg))} × ${z.done}${ch ? `<small class="${vol(z) > vol(a) ? 'good' : 'muted'}"> (${esc(ch)})</small>` : ''}</span></div>`;
  }).join('');
  const sel = names.find(n => exSel && sameEx(n, exSel)) || names[0];
  const pts = hist.filter(h => sameEx(h.name, sel)).map(h => ({ label: fmtShort(h.date), y: vol(h) }));
  return `<section class="card"><h3>Progression per övning</h3>${rows}
    <label class="lbl">Kurva</label><select data-exsel>${names.map(n => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    ${lineChart(pts, { color: 'var(--teal)', fmt: v => fmtN(v, 0) })}
    <p class="note">Vikt × reps per runda (kroppsvikt: reps). Progression: teknik, fler reps, tyngre klocka, sedan fler rundor.</p></section>`;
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
      ${progressionHtml()}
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
      <input class="kg" data-tpl="${k}" data-i="${i}" data-f="kg" inputmode="decimal" value="${x.kg != null && x.kg !== '' ? esc(typeof x.kg === 'number' ? fmtN(x.kg) : x.kg) : ''}" placeholder="kv" aria-label="Vikt kg">
      <button class="icon" data-act="tplUp" data-k="${k}" data-i="${i}" aria-label="Flytta upp">↑</button>
      <button class="icon" data-act="tplDel" data-k="${k}" data-i="${i}" aria-label="Ta bort">×</button></div>`).join('')}
    <div class="row"><button class="btn2" data-act="tplAdd" data-k="${k}">+ Övning</button><button class="btn2" data-act="tplReset" data-k="${k}">Standard</button></div>
    <button class="btn" style="--c:${{ A: 'var(--blue)', B: 'var(--purple)', C: 'var(--teal)' }[k]}" data-act="tplSave" data-k="${k}">Spara ${TYPES[k].label}</button>
    <p class="note">Övning, reps och vikt i kg (tomt = kroppsvikt). Gäller kommande pass. Sparad historik ändras inte.</p></section>`;
}
function viewInstallningar() {
  const p = active();
  return `<h2>Inställningar</h2>
    ${STRENGTH.map(tplEditor).join('')}
    <section class="card"><h3>Signaler</h3>
      <label class="switch"><span>Ljud</span><input type="checkbox" data-setting="sound" ${db.settings.sound ? 'checked' : ''}></label>
      <label class="switch"><span>Vibration <small class="muted">(om enheten stöder det)</small></span><input type="checkbox" data-setting="vibrate" ${db.settings.vibrate ? 'checked' : ''}></label>
      <div class="row"><button class="btn2" data-act="testSignal">Testa signal</button></div>
      <p class="note">På iPhone hörs inget ljud när ringljudet är avstängt med sidoreglaget.</p></section>
    <section class="card"><h3>Period</h3>
      ${p ? `<label class="lbl">Upplägg</label>
        <div class="chips" data-req="1" id="pProgram">${Object.entries(PROGRAMS).map(([k, v]) => `<button type="button" data-val="${k}" class="${(p.program || 'hybrid') === k ? 'on' : ''}">${v}</button>`).join('')}</div>
        <div class="row"><button class="btn2" data-act="saveProgram">Spara upplägg</button><button class="btn2" data-act="importRunstreak">Hämta från Runstreak</button></div>` : ''}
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
    ${syncSettings()}
    <section class="card"><h3>Säkerhetskopia</h3>
      <div class="row" style="margin-top:0"><button class="btn2" data-act="export">Exportera JSON</button><button class="btn2" data-act="import">Importera JSON</button></div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
      <p class="note">All data ligger bara på den här enheten. Exportera då och då.</p></section>
    <section class="card"><h3>Lägg till på hemskärmen</h3>
      <p class="muted" style="margin:0">Öppna sidan i Safari, tryck på Dela och välj ”Lägg till på hemskärmen”. Appen fungerar sedan utan nät.</p></section>
    <p class="note" style="text-align:center">HYBRID 84 · Ett pass i taget.</p>`;
}

/* ---------- Coach-synk ----------
   Valfri synk mot ett PRIVAT GitHub-repo som varje användare anger själv (ägare/repo + token).
   Token och repo sparas bara på enheten (egen nyckel, följer inte med i export eller synk).
   Upp:  app/hybrid84.json      (appens data)
   Ner:  garmin/daily.json, garmin/activities.json, rapporter/latest.json (skrivs av Garmin Coach) */
const SKEY = 'hybrid84-sync';
const CKEY = 'hybrid84-coach';
const SYNC_EVERY_MS = 10 * 60 * 1000;
const loadJ = k => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } };
let syncCfg = loadJ(SKEY) || { repo: '', token: '', lastSync: null, lastError: null };
let coach = loadJ(CKEY) || { daily: [], activities: [], report: null, updated: null };
const saveSync = () => localStorage.setItem(SKEY, JSON.stringify(syncCfg));
const saveCoach = () => localStorage.setItem(CKEY, JSON.stringify(coach));
const syncOn = () => !!(syncCfg.repo && syncCfg.token);
let syncBusy = false, pushTimer = null;

function b64enc(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
async function gh(path, { method = 'GET', body, raw = false, api = false } = {}) {
  const res = await fetch(`https://api.github.com/repos/${syncCfg.repo}/${api ? '' : 'contents/'}${path}`, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${syncCfg.token}`,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404) return null;
  if (res.status === 401) throw new Error('Token ogiltig eller utgången');
  if (res.status === 403) throw new Error('Token saknar behörighet till repot');
  if (!res.ok) throw new Error(`GitHub svarade ${res.status}`);
  return raw ? res.text() : res.json();
}
async function pushApp() {
  const meta = await gh('app/hybrid84.json');
  const content = JSON.stringify({ syncedAt: new Date().toISOString(), app: 'HYBRID 84', data: db }, null, 1);
  await gh('app/hybrid84.json', { method: 'PUT', body: { message: `App ${today()}`, content: b64enc(content), ...(meta?.sha ? { sha: meta.sha } : {}) } });
}
async function pullCoach() {
  const [d, a, r] = await Promise.all([
    gh('garmin/daily.json', { raw: true }),
    gh('garmin/activities.json', { raw: true }),
    gh('rapporter/latest.json', { raw: true }),
  ]);
  if (d) { const j = JSON.parse(d); coach.daily = j.days || []; coach.updated = j.updated || null; coach.fetchOk = j.ok !== false; coach.fetchMsg = j.message || null; }
  if (a) coach.activities = JSON.parse(a).activities || [];
  if (r) coach.report = JSON.parse(r);
  saveCoach();
}

/* Coachförslag (t.ex. från ChatGPT): öppna issues med etiketten "forslag" i datarepot.
   Hämtas separat från resten av synken, så att ett fel i uppladdningen inte stoppar dem och
   så att de kan hämtas varje gång appen öppnas. Kräver Issues: Read på token. */
async function pullSuggestions() {
  try {
    const list = await gh('issues?labels=forslag&state=open&sort=created&direction=desc&per_page=10', { api: true });
    coach.gpt = (list || []).filter(i => !i.pull_request).map(i => ({ number: i.number, title: i.title, body: i.body || '', created: i.created_at }));
    coach.gptError = null;
    if (applySuggestions()) save();
  } catch (e) {
    coach.gptError = /behörighet/.test(e.message) ? 'token saknar behörigheten Issues' : e.message;
  }
  coach.gptFetched = Date.now();
  saveCoach();
}
let sugBusy = false;
async function refreshSuggestions() {
  if (!syncOn() || sugBusy || syncBusy || !navigator.onLine) return;
  if (Date.now() - (coach.gptFetched || 0) < 15000) return; // skydd mot dubbelanrop vid snabba app-byten
  sugBusy = true;
  try { await pullSuggestions(); } finally {
    sugBusy = false;
    if (!$('.sheet-bg') && !W && ['coach', 'idag'].includes(tab)) render();
  }
}
/* Vilket datum ett förslag gäller: datumet i rubriken ("Förslag 2026-12-07: …"), annars dagen det skapades. */
const sugDate = g => (g.title.match(/\d{4}-\d{2}-\d{2}/) || [])[0] || ds(new Date(g.created));
/* Senaste öppna coachförslaget för idag, eller null. */
const todaysSuggestion = () => (coach.gpt || [])
  .filter(g => sugDate(g) === today())
  .sort((a, b) => b.created.localeCompare(a.created))[0] || null;
/* Vilket pass i cykeln ett förslag gäller: "Pass A"/"Pass B" i rubriken eller passnamnet,
   löpning om garmin-blocket är ett löppass eller rubriken nämner löpning. Annars null (vila m.m.). */
function sugSpec(g) {
  const block = (g.body.match(/```garmin\s*([\s\S]*?)```/) || [])[1];
  try { return block ? JSON.parse(block) : null; } catch { return null; } // trasigt block: gå på rubriken
}
function sugType(g) {
  const w = sugSpec(g);
  if (['A', 'B', 'C', 'run'].includes(w?.pass)) return w.pass;
  const txt = `${g.title.replace(/^förslag[^:]*:/i, '')} ${w?.name || ''}`;
  if (/\bpass\s*a\b/i.test(txt)) return 'A';
  if (/\bpass\s*b\b/i.test(txt)) return 'B';
  if (/\bpass\s*c\b/i.test(txt)) return 'C';
  if (w?.sport === 'running' || /löp|intervall|tempo|jogg/i.test(txt)) return 'run';
  return null;
}
/* Coachens övningar i garmin-blocket: [{ name, reps, kg }] där kg null = kroppsvikt. */
const sugExercises = w => Array.isArray(w?.exercises) && w.exercises.some(x => x?.name)
  ? w.exercises.filter(x => x?.name).slice(0, 12).map(x => ({ name: String(x.name).slice(0, 60), reps: String(x.reps ?? '').slice(0, 30), kg: num(x.kg) }))
  : null;
/* Lägger in coachens förslag i kalendern: dagen låses till förslagets pass och cykeln fortsätter
   därifrån. Varje förslag används en gång (så att "Byt pass" efteråt respekteras). Dagar som redan
   har ett registrerat pass, och dagar bakåt i tiden, rörs inte. Returnerar true om något ändrats. */
function applySuggestions() {
  const p = active();
  if (!p || !coach.gpt) return false;
  const t = today();
  const open = new Set(coach.gpt.map(g => g.number));
  p.pins = p.pins || {};
  let changed = false;
  // Ersatt eller struket förslag för en kommande dag: släpp låsningen.
  for (const [k, pin] of Object.entries(p.pins)) {
    if (dateOf(p, +k) > t && !open.has(pin.n) && !p.days[k]) { delete p.pins[k]; changed = true; }
  }
  const seen = new Set(db.coachSeen || []);
  const list = [...coach.gpt].filter(g => !seen.has(g.number))
    .sort((a, b) => sugDate(a).localeCompare(sugDate(b)) || a.created.localeCompare(b.created));
  for (const g of list) {
    seen.add(g.number); changed = true;
    const date = sugDate(g), type = sugType(g), day = diffDays(p.startDate, date) + 1;
    const w = sugSpec(g), ex = STRENGTH.includes(type) ? sugExercises(w) : null;
    if (ex && w.save_template === true) db.templates[type] = ex; // coachen justerar mallen för kommande pass
    if (!type || date < t || day < 1 || p.days[day]) continue;
    p.pins[day] = { type, n: g.number, ...(ex ? { exercises: ex } : {}) };
  }
  db.coachSeen = [...seen].slice(-100);
  return changed;
}
async function closeGpt(number) {
  await gh(`issues/${number}`, { api: true, method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
  coach.gpt = (coach.gpt || []).filter(x => x.number !== number);
  saveCoach();
}
async function syncNow({ quiet = false } = {}) {
  if (!syncOn() || syncBusy) return;
  if (!navigator.onLine) { if (!quiet) toast('Ingen uppkoppling'); return; }
  syncBusy = true;
  clearTimeout(pushTimer);
  const errors = [];
  try {
    // Varje steg för sig: ett fel i ett steg ska inte stoppa de andra.
    try { await pushApp(); } catch (e) { errors.push(e.message || String(e)); }
    try { await pullCoach(); } catch (e) { errors.push(e.message || String(e)); }
    await pullSuggestions();
    syncCfg.lastSync = Date.now();
    syncCfg.lastError = errors.length ? [...new Set(errors)].join('; ') : null;
    if (!quiet) toast(errors.length ? 'Synk misslyckades: ' + syncCfg.lastError : 'Synkat');
  } finally {
    syncBusy = false; saveSync();
    if (!$('.sheet-bg') && !W && ['coach', 'idag', 'installningar'].includes(tab)) render();
  }
}
function schedulePush() {
  if (!syncOn()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncNow({ quiet: true }), 4000);
}
const maybeSync = () => { if (syncOn() && Date.now() - (syncCfg.lastSync || 0) > SYNC_EVERY_MS) syncNow({ quiet: true }); };

/* Ny Garmin-hämtning i molnet: appen startar datarepots Action (workflow_dispatch) och väntar på
   resultatet. Görs automatiskt när datan är äldre än GARMIN_STALE_MS, och med knappen i Coach.
   Kräver Actions: Read and write på token; utan den hämtas datan bara enligt Actionens schema. */
const GARMIN_STALE_MS = 90 * 60 * 1000;
const DISPATCH_GAP_MS = 30 * 60 * 1000;
let garminBusy = false;
const garminAge = () => (coach.updated ? Date.now() - new Date(coach.updated).getTime() : Infinity);
const fmtAge = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} dagar`; };
async function fetchGarmin({ quiet = true } = {}) {
  if (!syncOn() || garminBusy || !navigator.onLine) return;
  garminBusy = true;
  const before = coach.updated;
  const rerender = () => { if (!$('.sheet-bg') && !W && ['coach', 'idag'].includes(tab)) render(); };
  rerender();
  try {
    try {
      const res = await fetch(`https://api.github.com/repos/${syncCfg.repo}/actions/workflows/garmin.yml/dispatches`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${syncCfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main' }),
      });
      if (res.status === 401) throw new Error('token ogiltig eller utgången');
      if (res.status === 403 || res.status === 404) throw new Error('token saknar behörigheten Actions: Read and write');
      if (!res.ok) throw new Error(`GitHub svarade ${res.status}`);
      coach.dispatchError = null;
    } catch (e) {
      coach.dispatchError = e.message; saveCoach();
      if (!quiet) toast('Kunde inte starta hämtningen: ' + e.message);
      return;
    }
    coach.lastDispatch = Date.now(); saveCoach();
    if (!quiet) toast('Hämtar från Garmin, tar 1–3 minuter');
    // Actionen tar normalt 1–2 minuter. Titta efter ny data var 20:e sekund i upp till 5 minuter.
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 20000));
      try { await pullCoach(); } catch { /* försök igen nästa varv */ }
      if (coach.updated && coach.updated !== before) {
        if (!quiet) toast(coach.fetchOk ? 'Garmin-data uppdaterad' : 'Garmin-hämtningen misslyckades');
        return;
      }
    }
    if (!quiet) toast('Ingen ny Garmin-data än. Försök igen om en stund.');
  } finally {
    garminBusy = false;
    rerender();
  }
}
/* Automatiskt: när appen öppnas och Garmin-datan är gammal. Ett behörighetsfel stoppar försöken
   tills token har sparats om (saveSync nollställer det). */
const maybeFetchGarmin = () => {
  if (syncOn() && !coach.dispatchError && garminAge() > GARMIN_STALE_MS && Date.now() - (coach.lastDispatch || 0) > DISPATCH_GAP_MS) fetchGarmin();
};

/* Enkel och säker markdown: rubriker, listor, fetstil, kursiv. All text escapas först. */
function md(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])_(.+?)_(?=[\s).,!?]|$)/g, '$1<i>$2</i>').replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,!?]|$)/g, '$1<i>$2</i>');
  let out = '', list = null;
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  for (const line of String(src || '').split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); const h = Math.min(4, m[1].length + 2); out += `<h${h}>${inline(m[2])}</h${h}>`; }
    else if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
    else if (!line.trim() || /^\s*(-{3,}|\*{3,})\s*$/.test(line)) close();
    else { close(); out += `<p>${inline(line)}</p>`; }
  }
  close();
  return out;
}

const READY_TXT = { PRIME: 'Topp', HIGH: 'Hög', MODERATE: 'Måttlig', LOW: 'Låg', POOR: 'Mycket låg' };
const readyColor = s => (s == null ? 'var(--muted)' : s >= 60 ? 'var(--green)' : s >= 40 ? 'var(--orange)' : 'var(--red)');
const latestDay = () => [...coach.daily].reverse().find(r => r.sleep_min != null || r.training_readiness != null) || coach.daily[coach.daily.length - 1] || null;
const avgOf = (rows, k) => { const v = rows.map(r => r[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const GTYPE = t => (t || '').includes('running') ? 'Löpning' : (t || '').includes('strength') ? 'Styrka' : (t || '').includes('cycling') ? 'Cykel' : (t || '').includes('walking') ? 'Promenad' : (t || 'Pass').replace(/_/g, ' ');

/* ---------- Träningsförslag ----------
   Regelbaserat: återhämtning från Garmin (senaste natten + 7-dagarssnitt) avgör hur hårt,
   cykeln i appen avgör vad. Grönt = kör som planerat, gult = lättare, rött = vila/promenad. */
function recovery() {
  const days = coach.daily;
  if (!days.length) return null;
  const g = latestDay();
  if (!g || diffDays(g.date, today()) > 1) return { stale: true, g };
  const prev7 = days.filter(x => x.date < g.date).slice(-7);
  const rhr7 = avgOf(prev7, 'resting_hr'), sleep7 = avgOf(prev7, 'sleep_min');
  const red = [], yellow = [];
  const R = g.training_readiness, A = g.acwr, S = g.sleep_min, H = g.hrv_last_night, HW = g.hrv_weekly_avg;
  if (R != null) (R < 25 ? red : R < 50 ? yellow : []).push(`beredskap ${R}`);
  if (A != null) (A > 1.5 ? red : A > 1.3 ? yellow : []).push(`belastningskvot ${fmtN(A, 1)}`);
  if (S != null) (S < 300 ? red : S < 390 ? yellow : []).push(`sömn ${Math.floor(S / 60)}:${pad(S % 60)} h`);
  if (H != null && HW) (H < HW * 0.8 ? red : H < HW * 0.9 ? yellow : []).push(`HRV ${H} (snitt ${HW})`);
  if (g.resting_hr != null && rhr7 != null && g.resting_hr >= rhr7 + 5) (g.resting_hr >= rhr7 + 8 ? red : yellow).push(`vilopuls ${g.resting_hr} (snitt ${fmtN(rhr7, 0)})`);
  if (['LOW', 'POOR'].includes(g.hrv_status)) yellow.push('HRV-status låg');
  // Ett enskilt rött värde ger gult; två röda eller rött + flera gula ger rött.
  const level = red.length >= 2 || (red.length === 1 && yellow.length >= 2) ? 'red' : red.length || yellow.length ? 'yellow' : 'green';
  return { level, reasons: [...red, ...yellow], g, sleep7 };
}

function suggestion(p, type) {
  const rec = recovery();
  const level = rec && !rec.stale ? rec.level : 'green';
  const done = doneEntries(p);
  const out = { level, reasons: rec?.reasons || [], stale: !rec || rec.stale, title: '', lines: [] };

  if (type === 'run') {
    const runs = done.filter(e => e.type === 'run');
    const lastQ = [...runs].reverse().findIndex(e => e.kind && e.kind !== 'easy');
    const easySinceQ = lastQ === -1 ? runs.length : lastQ;
    const lastQKind = lastQ === -1 ? null : runs[runs.length - 1 - lastQ].kind;
    const okLoad = !rec || rec.stale || rec.g.acwr == null || rec.g.acwr <= 1.2;
    if (level === 'red') {
      out.title = 'Vila eller promenad';
      out.lines = ['20–30 min promenad i lugnt tempo, eller helt vila.', 'Markera dagen som vila, så väntar löprundan till i morgon.'];
    } else if (level === 'yellow') {
      out.title = 'Kort och lugn löpning';
      out.lines = ['20–30 min mycket lugnt, du ska kunna prata hela tiden (zon 1–2).', 'Känns det tungt efter 10 min: gå hem eller växla till promenad.'];
    } else if (easySinceQ >= 2 && okLoad) {
      if (lastQKind === 'interval') {
        out.title = 'Tempopass';
        out.lines = ['10 min lugn uppvärmning.', '2 × 8 min i tempofart (ansträngt men kontrollerat, RPE 7) med 3 min jogg emellan.', '5–10 min lugn nedjogg.'];
      } else {
        out.title = 'Intervaller';
        out.lines = ['10 min lugn uppvärmning.', '6 × 2 min snabbt (RPE 8) med 2 min lugn jogg emellan.', '5–10 min lugn nedjogg.'];
      }
    } else {
      out.title = 'Lugn löpning';
      out.lines = ['30–40 min i pratfart, RPE 3–4. Inget fartmål.', 'Avsluta gärna med 4 × 20 s stegringar om benen känns pigga.'];
    }
  } else {
    // Progression i ordning: teknik → fler reps → tyngre klocka → fler rundor. Bara pass i nya strukturen räknas.
    const last = done.filter(e => e.type === type && e.tpl === 2).slice(-1)[0];
    const hardLast = last?.rpe != null && last.rpe >= 9;
    const top = (last?.exercises || []).filter(x => x.done != null && repNums(x.reps).length && x.done >= Math.max(...repNums(x.reps)));
    if (level === 'red') {
      out.title = 'Vila eller rörlighet';
      out.lines = ['Hoppa över kettlebellpasset idag.', '10–15 min lätt rörlighet eller en promenad räcker.'];
    } else if (level === 'yellow') {
      out.title = `${TYPES[type].label}, lugnare`;
      out.lines = ['Samma vikter som förra gången och 3–4 reps kvar i tanken.', 'Ta gärna lite längre vila, RPE runt 6–7.', type === 'C' ? 'Lugnare swings, inga maxförsök.' : 'Fokus på teknik och fullt rörelseomfång.'];
    } else {
      out.title = TYPES[type].label;
      out.lines = [
        !last ? 'Första passet: hitta en vikt där du har 1–3 reps kvar i varje övning.'
          : hardLast ? `Förra passet var tungt (RPE ${last.rpe}): samma vikter, sikta på samma reps med bättre teknik.`
          : top.length ? `Toppen av intervallet förra gången: ${top.slice(0, 3).map(x => `${x.name} (${kgTxt(x.kg)} × ${x.done})`).join(', ')}. Prova tyngre klocka där.`
          : 'Sikta på 1–2 reps mer än förra gången i några övningar, samma vikt.',
        'Kontrollerade reps, 60 s vila mellan rundorna. Teknik före antal rundor.',
      ];
    }
  }
  return out;
}
const LEVEL = { green: ['var(--green)', 'Grönt'], yellow: ['var(--orange)', 'Gult'], red: ['var(--red)', 'Rött'] };

function coachCard(p, type, entry) {
  if (!syncOn() || !p) return '';
  const g = latestDay();
  if (!g) return `<section class="card"><h3>Förslag idag</h3><p class="muted" style="margin:0">Ingen Garmin-data hämtad än.</p><div class="row"><button class="btn2" data-act="syncNow">Synka nu</button></div></section>`;
  const metrics = `<div class="cm-row">
      <div><b style="color:${readyColor(g.training_readiness)}">${g.training_readiness ?? '–'}</b><small>beredskap</small></div>
      <div><b>${g.sleep_min != null ? Math.floor(g.sleep_min / 60) + ':' + pad(g.sleep_min % 60) : '–'}</b><small>sömn</small></div>
      <div><b>${g.hrv_last_night ?? '–'}</b><small>HRV</small></div>
      <div><b>${g.acwr != null ? fmtN(g.acwr, 1) : '–'}</b><small>belastning</small></div></div>`;
  if (entry) {
    return `<section class="card coachmini" data-act="tab" data-tab="coach"><div class="cm-top"><h3 style="margin:0">Återhämtning</h3></div>${metrics}</section>`;
  }
  const s = suggestion(p, type);
  const [col, lab] = LEVEL[s.level];
  const statusTxt = s.stale ? 'Garmin-data saknas' : lab;
  const why = s.reasons.length ? `Därför: ${esc(s.reasons.join(', '))}.` : s.stale ? 'Förslaget bygger bara på cykeln. Synka eller kontrollera Garmin-hämtningen.' : 'Återhämtningen ser bra ut.';
  const c = todaysSuggestion();
  if (c) {
    // Coachens förslag går före den automatiska regeln. Garmins status visas separat under.
    return `<section class="card sugg" style="--c:var(--blue)">
      <div class="cm-top"><h3 style="margin:0">Förslag idag</h3><span class="lvl">Coach</span></div>
      <div class="sg-title">${esc(c.title.replace(/^förslag[^:]*:\s*/i, '') || 'Coachens förslag')}</div>
      <div class="md">${md(c.body)}</div>
      <div class="row"><button class="btn2" data-act="gptDone" data-n="${c.number}">Klar</button></div>
      <div class="garmin-status" style="--c:${col}" data-act="tab" data-tab="coach">
        <div class="cm-top"><span class="muted" style="font-size:13px;font-weight:600">Garmin-status</span><span class="lvl">${statusTxt}</span></div>
        <p class="note" style="margin-top:4px">${why}</p>
        ${metrics}</div></section>`;
  }
  const gptNote = coach.gptError ? `<p class="note" style="margin-top:8px;color:var(--orange)">Coachförslag kunde inte hämtas: ${esc(coach.gptError)}.</p>` : '';
  return `<section class="card coachmini sugg" style="--c:${col}" data-act="tab" data-tab="coach">
    <div class="cm-top"><h3 style="margin:0">Förslag idag</h3><span class="lvl">${statusTxt}</span></div>
    <div class="sg-title">${esc(s.title)}</div>
    <ul class="sg">${s.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
    <p class="note" style="margin-top:8px">${why}</p>
    ${gptNote}${metrics}</section>`;
}

function viewCoach() {
  if (!syncOn()) {
    return `<h2>Coach</h2><section class="card"><p class="muted" style="margin-top:0">Koppla appen till ditt Garmin-datarepo för att få träningsförslag efter din återhämtning, och se sömn, HRV och träningsbelastning här.</p>
      <button class="btn" style="--c:var(--text)" data-act="tab" data-tab="installningar">Ställ in synk</button></section>`;
  }
  const r = coach.report;
  const days = coach.daily.slice(-28);
  const g = latestDay();
  const wk7 = days.slice(-7);
  const lastSync = syncCfg.lastSync ? new Date(syncCfg.lastSync).toLocaleString('sv-SE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'aldrig';
  const pts = k => days.filter(x => x[k] != null).map(x => ({ label: fmtShort(x.date), y: x[k] }));
  // Löpvolym per vecka (måndag–söndag) från Garmin
  const weeks = {};
  for (const a of coach.activities) {
    if (!(a.type || '').includes('running') || !a.date) continue;
    const d = parseDs(a.date); const mon = addDays(a.date, -((d.getDay() + 6) % 7));
    weeks[mon] = (weeks[mon] || 0) + (a.distance_km || 0);
  }
  const wkBars = Object.keys(weeks).sort().slice(-8).map(k => ({ label: fmtShort(k), value: Math.round(weeks[k] * 10) / 10 }));
  const acts = [...coach.activities].sort((a, b) => (b.start || '').localeCompare(a.start || '')).slice(0, 10);

  const age = garminAge();
  return `<div class="calhead"><h2>Coach</h2><button class="btn2" style="flex:none" data-act="syncNow">${syncBusy ? 'Synkar…' : 'Synka'}</button></div>
    ${syncCfg.lastError ? `<div class="banner"><div><b>Synkfel</b><br><span class="muted">${esc(syncCfg.lastError)}</span></div><button data-act="tab" data-tab="installningar">Åtgärda</button></div>` : ''}
    ${coach.updated && coach.fetchOk === false ? `<div class="banner"><div><b>Garmin-hämtningen misslyckades</b><br><span class="muted">${esc(coach.fetchMsg || 'Se data/status.json i datarepot.')}</span></div></div>` : ''}
    <section class="card"><div class="cm-top"><h3 style="margin:0">Garmin</h3><span class="muted" style="font-size:13px">${garminBusy ? 'Hämtar…' : coach.updated ? `hämtat för ${fmtAge(age)} sedan` : 'inte hämtat'}</span></div>
      <button class="btn" style="--c:var(--text)" data-act="fetchGarmin" ${garminBusy ? 'disabled' : ''}>${garminBusy ? 'HÄMTAR FRÅN GARMIN…' : 'Hämta från Garmin nu'}</button>
      <p class="note">${coach.dispatchError ? `<span style="color:var(--orange)">Appen kan inte starta hämtningen: ${esc(coach.dispatchError)}.</span> Datan hämtas ändå varannan timme 06–22.` : 'Hämtas själv varannan timme 06–22, och när du öppnar appen och datan är äldre än 1,5 h.'}</p></section>
    ${(() => { const p = active(); if (!p || dayOf(p) < 1) return ''; const x = plan(p)[dayOf(p) - 1]; return coachCard(p, x.entry?.status === 'done' ? x.entry.type : x.planned, x.entry); })()}
    ${r ? `<section class="card report"><div class="muted" style="font-size:13px">Rapport · ${fmtDate(r.date)}</div><div class="md">${md(r.markdown)}</div></section>` : ''}
    ${g ? `<div class="tiles">
      <div class="tile"><div class="v" style="color:${readyColor(g.training_readiness)}">${g.training_readiness ?? '–'}</div><div class="k">Träningsberedskap${g.training_readiness_level ? ' · ' + (READY_TXT[g.training_readiness_level] || g.training_readiness_level) : ''}</div></div>
      <div class="tile"><div class="v">${g.sleep_min != null ? Math.floor(g.sleep_min / 60) + ':' + pad(g.sleep_min % 60) : '–'}<small>h</small></div><div class="k">Sömn${g.sleep_score != null ? ' · poäng ' + g.sleep_score : ''}</div></div>
      <div class="tile"><div class="v">${g.hrv_last_night ?? '–'}<small>ms</small></div><div class="k">HRV i natt${g.hrv_weekly_avg != null ? ' · snitt ' + g.hrv_weekly_avg : ''}</div></div>
      <div class="tile"><div class="v">${g.resting_hr ?? '–'}<small>bpm</small></div><div class="k">Vilopuls${avgOf(wk7, 'resting_hr') != null ? ' · 7 d ' + fmtN(avgOf(wk7, 'resting_hr'), 0) : ''}</div></div>
      <div class="tile"><div class="v">${g.body_battery_wake ?? '–'}</div><div class="k">Body Battery vid uppvaknande</div></div>
      <div class="tile"><div class="v" style="color:${g.acwr == null ? 'inherit' : g.acwr > 1.5 ? 'var(--red)' : g.acwr > 1.3 ? 'var(--orange)' : g.acwr < 0.8 ? 'var(--blue)' : 'var(--green)'}">${g.acwr != null ? fmtN(g.acwr, 1) : '–'}</div><div class="k">Belastningskvot (akut/kronisk)</div></div>
    </div>` : ''}
    <section class="card"><h3>HRV i natt (ms)</h3>${lineChart(pts('hrv_last_night'), { color: 'var(--green)', fmt: v => fmtN(v, 0) })}</section>
    <section class="card"><h3>Sömn (h)</h3>${lineChart(days.filter(x => x.sleep_min != null).map(x => ({ label: fmtShort(x.date), y: x.sleep_min / 60 })), { color: 'var(--purple)' })}</section>
    <section class="card"><h3>Vilopuls (bpm)</h3>${lineChart(pts('resting_hr'), { color: 'var(--red)', fmt: v => fmtN(v, 0) })}</section>
    <section class="card"><h3>Träningsberedskap</h3>${lineChart(pts('training_readiness'), { color: 'var(--blue)', fmt: v => fmtN(v, 0) })}</section>
    <section class="card"><h3>Löpning per vecka enligt Garmin (km)</h3>${barChart(wkBars, { color: 'var(--orange)' })}</section>
    <section class="card"><h3>Senaste passen på klockan</h3>${acts.length ? `<ul class="hist">${acts.map(a => `<li class="${(a.type || '').includes('running') ? 'c-run' : 'c-b'}"><span class="dot"></span>
      <div class="m"><div>${esc(GTYPE(a.type))}${a.distance_km ? ` · ${fmtN(a.distance_km, 2)} km` : ''}${a.duration_min ? ` · ${mmss(a.duration_min * 60)}` : ''}${a.pace_min_per_km && (a.type || '').includes('running') ? ` · ${a.pace_min_per_km} /km` : ''}</div>
      <div>${[a.avg_hr ? `${Math.round(a.avg_hr)} bpm` : '', a.training_load ? `belastning ${Math.round(a.training_load)}` : '', a.aerobic_te ? `TE ${fmtN(a.aerobic_te, 1)}` : ''].filter(Boolean).join(' · ')}</div></div>
      <div class="d">${a.date ? fmtDate(a.date) : ''}</div></li>`).join('')}</ul>` : '<p class="empty">Inga pass hämtade.</p>'}</section>
    <section class="card"><h3>Meddelande till coachen</h3>
      <textarea id="coachNote" rows="3" placeholder="T.ex. ont i vänster vad, sov dåligt, vill springa längre på helgen…"></textarea>
      <button class="btn" style="--c:var(--text)" data-act="saveCoachNote">Skicka</button>
      ${(db.coachNotes || []).slice(-3).reverse().map(n => `<div class="summary"><div class="s2" style="margin:0">${fmtDate(n.date)}: ${esc(n.text)}</div></div>`).join('')}
      <p class="note">Coachen läser dina pass, RPE, kommentarer, mått och meddelanden vid nästa morgonrapport.</p></section>
    <p class="note" style="text-align:center">Senast synkat ${lastSync}${coach.updated ? ' · Garmin-data från ' + esc(String(coach.updated).replace('T', ' ').slice(0, 16)) : ''}</p>`;
}

function syncSettings() {
  return `<section class="card"><h3>Synk med Garmin-coach</h3>
    <p class="muted" style="margin-top:0">Ange ditt eget privata datarepo och en GitHub-token som bara har åtkomst till det repot (Contents: Read and write, Issues: Read and write för förslag från ChatGPT, och Actions: Read and write för att hämta från Garmin direkt). Token sparas bara på den här enheten.</p>
    ${syncOn() && coach.dispatchError ? `<p class="note" style="color:var(--orange)">Appen kan inte starta Garmin-hämtningen: ${esc(coach.dispatchError)}.</p>` : ''}
    ${syncOn() && coach.gptError ? `<p class="note" style="color:var(--orange)">Förslag från ChatGPT kan inte hämtas: ${esc(coach.gptError)}. Ge token behörigheten Issues: Read and write.</p>` : ''}
    <label class="lbl">Datarepo (ägare/repo)</label><input id="sRepo" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="användarnamn/Hybrid84-data" value="${esc(syncCfg.repo)}">
    <label class="lbl">Token</label><input id="sToken" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${syncCfg.token ? '•••••••• (sparad)' : 'github_pat_…'}">
    <div class="row"><button class="btn2" data-act="saveSync">Spara och synka</button>${syncOn() ? '<button class="btn2 danger" data-act="forgetSync">Koppla från</button>' : ''}</div>
    <p class="note">${syncOn() ? (syncCfg.lastError ? `Senaste synk misslyckades: ${esc(syncCfg.lastError)}` : syncCfg.lastSync ? `Senast synkat ${new Date(syncCfg.lastSync).toLocaleString('sv-SE')}` : 'Inte synkat än.') : 'Ej kopplad. Appen fungerar som vanligt utan synk.'}</p></section>`;
}

const VIEWS = { idag: viewIdag, kalender: viewKalender, statistik: viewStatistik, coach: viewCoach, installningar: viewInstallningar };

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

function strengthFields(v, showTime, exercises) {
  return `${exercises ? exFields(exercises) : ''}<label class="lbl">Rundor</label>${stepper('rounds', v.rounds ?? 0)}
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
    // Äldre pass (före Push/Pull/Legs) behåller sina övningar; nya pass loggar vikt och reps.
    const legacy = ex?.status === 'done' && ex.type === type && ex.tpl !== 2 && ex.exercises;
    logForm.list = legacy ? null : prefillEx(prev?.tpl === 2 && prev.exercises ? clone(prev.exercises) : workoutExercises(p, day, type));
    html += strengthFields(prev || { rounds: 4 }, true, logForm.list);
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
    entry = logForm.list
      ? { status: 'done', type, ...readStrength(s), tpl: 2, exercises: readEx(s, logForm.list) }
      : { status: 'done', type, ...readStrength(s), exercises: prev.exercises };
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
  W = { periodId: p.id, day, type, extra, exercises: workoutExercises(extra ? null : p, day, type), phase: 'ready' };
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
      <p class="note">Alla övningar i en runda, vila 60 s, upprepa tills tiden är slut. Kontrollerade reps med fullt rörelseomfång och 1–3 reps kvar i tanken. Teknik och muskelbelastning före antal rundor.${W.type === 'C' ? ' Swings explosivt, inte till utmattning.' : ''}</p>
      <div class="w-actions"><button class="btn big" data-act="wStart">STARTA</button>
      <div class="row"><button class="btn2" data-act="wCancel">Avbryt</button></div></div></div>`;
    return;
  }
  if (W.phase === 'done') {
    box.className = '';
    stopTick(); wake(false);
    box.innerHTML = `<div class="wrap">${top}
      <div class="w-hero"><div class="w-label" style="color:var(--green)">KLART</div><div class="w-big">${W.rounds}</div><div class="w-sub">rundor · ${mmss(W.durationSec)}</div></div>
      <div class="sheet" style="border-radius:20px;border:1px solid var(--line);padding-top:4px">${strengthFields({ rounds: W.rounds }, false, prefillEx(W.exercises))}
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
    const program = readChips(document, '#program') || 'hybrid';
    const p = { id: uid(), name: `Period ${db.periods.length + 1}`, program, startDate: sd, createdAt: Date.now(), days: {}, checkins: {}, shifts: {}, extras: {}, pins: {}, cycleV2From: 1 };
    if (program === 'hybrid') shiftTo(p, 1, readChips(document, '#firstType') || 'A');
    const rs = program === 'streak' && $('#useRunstreak')?.checked ? runstreakLocal() : null;
    const n = rs ? importRunstreak(p, rs) : 0;
    db.periods.push(p); db.activePeriodId = p.id; save(); render();
    if (n) toast(`${n} löprundor hämtade från Runstreak`);
    navigator.storage?.persist?.();
  },
  saveProgram: () => {
    const p = active(), v = readChips(document, '#pProgram') || 'hybrid';
    if ((p.program || 'hybrid') === v) { toast('Oförändrat'); return; }
    p.program = v; save(); render(); toast(`Upplägg: ${PROGRAMS[v]}`);
  },
  importRunstreak: () => {
    const rs = runstreakLocal();
    if (rs) {
      const p = active(), n = importRunstreak(p, rs); save(); render();
      toast(n ? `${n} löprundor hämtade från Runstreak` : 'Inga nya löprundor att hämta');
      return;
    }
    // Runstreak ligger i en egen låda (t.ex. på hemskärmen): ta exportfilen i stället.
    if (confirm('Hittar ingen Runstreak-data här. Öppna Runstreak, tryck Exportera och välj sedan filen. Välja fil nu?')) $('#importFile').click();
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
    if (p.pins?.[day]) delete p.pins[day]; // eget val går före coachens låsning
    shiftTo(p, day, readChips(el.closest('.sheet'), '.types'));
    save(); closeSheet(); render();
  },
  newPeriod: () => {
    if (!confirm('Starta en ny period från idag? Den nuvarande sparas i historiken.')) return;
    const p = { id: uid(), name: `Period ${db.periods.length + 1}`, startDate: today(), createdAt: Date.now(), days: {}, checkins: {}, shifts: {}, extras: {}, pins: {}, cycleV2From: 1 };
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
    const next = isStreak(p) ? 'A' : plan(p, Math.max(horizon(p), day + 1))[day].planned; // nästa väntande pass i cykeln
    sheet(`<h2>Lägg till pass</h2><p class="muted" style="margin:0">Dag ${day} · ${fmtDate(dateOf(p, day))}.${isStreak(p) ? '' : ' Räknas som ett pass i cykeln.'}</p>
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
  tplAdd: el => { drafts[el.dataset.k].push({ name: '', reps: '', kg: '' }); redrawTpl(el.dataset.k); },
  tplDel: el => { drafts[el.dataset.k].splice(+el.dataset.i, 1); redrawTpl(el.dataset.k); },
  tplUp: el => { const l = drafts[el.dataset.k], i = +el.dataset.i; if (i > 0) [l[i - 1], l[i]] = [l[i], l[i - 1]]; redrawTpl(el.dataset.k); },
  tplReset: el => { drafts[el.dataset.k] = clone(DEFAULT_TEMPLATES[el.dataset.k]); redrawTpl(el.dataset.k); },
  tplSave: el => {
    const k = el.dataset.k;
    const list = drafts[k].map(x => ({ name: String(x.name).trim(), reps: String(x.reps).trim(), kg: num(x.kg) })).filter(x => x.name);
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
  syncNow: () => syncNow(),
  fetchGarmin: () => fetchGarmin({ quiet: false }),
  gptDone: async el => {
    try { await closeGpt(+el.dataset.n); render(); toast('Markerat som klart'); }
    catch (e) { toast('Kunde inte markera: ' + e.message); }
  },
  saveSync: () => {
    const repo = $('#sRepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
    const tok = $('#sToken').value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { toast('Ange repo som ägare/repo'); return; }
    if (!tok && !syncCfg.token) { toast('Ange token'); return; }
    syncCfg.repo = repo;
    if (tok) syncCfg.token = tok;
    syncCfg.lastError = null; saveSync();
    coach.dispatchError = null; saveCoach(); // ny token: försök starta Garmin-hämtningen igen
    syncNow();
  },
  forgetSync: () => {
    if (!confirm('Koppla från synken? Token och hämtad coachdata tas bort från enheten. Din träningsdata finns kvar.')) return;
    syncCfg = { repo: '', token: '', lastSync: null, lastError: null }; saveSync();
    coach = { daily: [], activities: [], report: null, updated: null }; saveCoach();
    render(); toast('Frånkopplad');
  },
  saveCoachNote: () => {
    const text = $('#coachNote').value.trim();
    if (!text) { toast('Skriv något först'); return; }
    db.coachNotes = db.coachNotes || [];
    db.coachNotes.push({ date: today(), at: Date.now(), text });
    save(); render(); toast(syncOn() ? 'Skickas till coachen' : 'Sparat');
  },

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
    putEntry(p, W.day, W.extra ? 'new' : null, { status: 'done', type: W.type, rounds: f.rounds, rpe: f.rpe, comment: f.comment, durationSec: W.durationSec, tpl: 2, exercises: readEx(box, W.exercises), date: dateOf(p, W.day), savedAt: Date.now() });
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
    if (g.id === 'program') { // startvyn: visa fälten för valt upplägg
      const v = chip.dataset.val;
      $$('[data-prog]').forEach(x => { x.hidden = x.dataset.prog !== v || (x.classList.contains('note') && !runstreakLocal()); });
    }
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
  if (t.matches('[data-exsel]')) { exSel = t.value; render(); }
  if (t.id === 'importFile' && t.files[0]) {
    t.files[0].text().then(txt => {
      let r;
      try { r = JSON.parse(txt); } catch { toast('Filen är inte giltig JSON'); return; }
      // Export från Runstreak: lägg in löprundorna i aktiv period i stället för att ersätta allt.
      const rsEntries = r?.app === 'runstreak' ? r.entries : r && !r.version && Object.keys(r).some(k => /^\d{4}-\d{2}-\d{2}$/.test(k)) ? r : null;
      if (rsEntries) {
        const p = active();
        if (!p) { toast('Starta en period först'); return; }
        const n = importRunstreak(p, rsEntries); save(); render();
        toast(n ? `${n} löprundor hämtade från Runstreak` : 'Inga nya löprundor i filen');
        return;
      }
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
    syncThenGarmin();
    refreshSuggestions(); // nya coachförslag varje gång appen återaktiveras, oavsett 10-minutersgränsen
  } else if (pushTimer && syncOn()) {
    syncNow({ quiet: true }); // skicka osynkade ändringar innan appen hamnar i bakgrunden
  }
});
window.addEventListener('online', () => syncThenGarmin());

/* Först vanlig synk (som kan ha hämtat ny data från schemat), sedan en ny Garmin-hämtning om datan fortfarande är gammal. */
async function syncThenGarmin() {
  if (syncOn() && Date.now() - (syncCfg.lastSync || 0) > SYNC_EVERY_MS) await syncNow({ quiet: true });
  maybeFetchGarmin();
}

render();
if (W) renderW();
syncThenGarmin();
refreshSuggestions();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
