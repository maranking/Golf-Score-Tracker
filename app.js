'use strict';

/* ---------- Storage ---------- */

const KEYS = {
  players: 'gst.players',
  courses: 'gst.courses',
  round: 'gst.round',
  history: 'gst.history',
  settings: 'gst.settings',
};
const LEGACY_KEY = 'golf-score-tracker';
const MAX_PLAYERS = 8;
const DEFAULT_HI = 28;
const COLORS = ['#2d6a2d', '#1f5f7a', '#8a5a1a', '#5a2d7a', '#a03a3a', '#2d7a6a', '#7a6a1a', '#4a4a8a'];

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {
    alert('Could not save: device storage may be full.');
  }
}

const db = {
  players: load(KEYS.players, []),
  courses: load(KEYS.courses, []),
  round: load(KEYS.round, null),
  history: load(KEYS.history, []),
  settings: Object.assign({ allowance: 95, email: '', lastCourseId: '', lastPlayers: [] }, load(KEYS.settings, {})),
};

function save(which) {
  store(KEYS[which], db[which]);
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const fmtHi = (hi) => (hi === null || hi === undefined || hi === '' ? '–' : (hi < 0 ? '+' + Math.abs(hi) : String(hi)));
const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtToPar = (n) => (n === 0 ? 'E' : n > 0 ? '+' + n : String(n));

/* Preset players and courses, added once on first run */
const PRESET_PLAYERS = ['Guy', 'Dylan', 'Alex'];
// South Cerney GC, Gloucestershire. Par and SI from the club scorecard; men's rating/slope as listed by 18Birdies.
const SC_PAR = [4, 4, 4, 4, 4, 3, 4, 3, 5, 3, 4, 4, 4, 4, 3, 5, 3, 5];
const SC_SI = [17, 6, 11, 14, 5, 10, 2, 15, 3, 13, 4, 16, 7, 1, 18, 12, 9, 8];
const PRESET_COURSES = [
  { name: 'South Cerney', tee: 'White', rating: 68.7, slope: 117 },
  { name: 'South Cerney', tee: 'Yellow', rating: 67.2, slope: 113 },
].map((c) => ({ ...c, holes: SC_PAR.map((par, i) => ({ par, si: SC_SI[i] })) }));

function seedPresets() {
  if (localStorage.getItem('gst.seeded')) return;
  localStorage.setItem('gst.seeded', '1');
  PRESET_PLAYERS.forEach((name) => {
    if (!db.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) db.players.push({ id: uid(), name, hi: DEFAULT_HI });
  });
  PRESET_COURSES.forEach((c) => {
    if (!db.courses.some((x) => x.name === c.name && x.tee === c.tee)) db.courses.push({ id: uid(), ...c });
  });
  save('players');
  save('courses');
}

/* Carry over a round in progress from the old single-screen version */
function migrateLegacy() {
  const old = load(LEGACY_KEY, null);
  if (!old || localStorage.getItem('gst.migrated')) return;
  localStorage.setItem('gst.migrated', '1');
  if (!Array.isArray(old.players)) return;
  const names = (old.playerNames || []).slice(0, old.numPlayers || 4);
  names.forEach((n) => {
    if (n && !/^Player \d+$/.test(n) && !db.players.some((p) => p.name === n)) {
      db.players.push({ id: uid(), name: n, hi: null });
    }
  });
  save('players');
  const numHoles = old.numHoles === 9 ? 9 : 18;
  const scores = old.players.slice(0, names.length).map((p) => (p || []).slice(0, numHoles));
  if (!db.round && scores.some((s) => s.some((g) => g > 0))) {
    db.round = {
      id: uid(),
      date: new Date().toISOString(),
      courseId: null,
      course: genericCourse(),
      holesMode: numHoles === 9 ? 'front' : '18',
      holeNums: range(1, numHoles),
      allowance: db.settings.allowance,
      cur: 0,
      players: names.map((n, i) => ({ pid: db.players.find((p) => p.name === n)?.id || null, name: n, hi: null, ph: 0, color: COLORS[i % 8] })),
      scores: scores.map((s) => { while (s.length < numHoles) s.push(0); return s; }),
    };
    save('round');
  }
}

/* ---------- Golf maths ---------- */

function genericCourse() {
  return { name: 'Quick round', generic: true, holes: range(1, 18).map((i) => ({ par: 4, si: i })) };
}

/* World Handicap System: Course Handicap = HI × Slope/113 + (Course Rating − Par), then × allowance */
function calcPlayingHcp(hi, course, nPlayed, allowance) {
  if (hi === null || hi === undefined || hi === '' || isNaN(hi)) return 0;
  const coursePar = sum(course.holes.map((h) => h.par));
  const nine = course.holes.length === 9;
  const base = nine ? hi / 2 : hi;
  let ch = base;
  if (course.rating && course.slope) ch = (base * course.slope) / 113 + (course.rating - coursePar);
  if (!nine && nPlayed === 9) ch /= 2;
  return Math.round((ch * allowance) / 100);
}

/* Shots received on each hole played, allocated by Stroke Index (SI) order among the holes played */
function strokeAllocation(round, ph) {
  const planned = round.plannedHoles || round.holeNums;
  const n = planned.length;
  const order = planned
    .map((h, i) => ({ i, si: round.course.holes[h - 1].si || 99 }))
    .sort((a, b) => a.si - b.si || a.i - b.i);
  const byPlanned = Array(n).fill(0);
  const res = byPlanned;
  const abs = Math.abs(ph);
  const base = Math.floor(abs / n);
  const extra = abs % n;
  order.forEach((o, rank) => {
    if (ph >= 0) res[o.i] = base + (rank < extra ? 1 : 0);
    else res[o.i] = -(base + (rank >= n - extra ? 1 : 0)); // plus handicaps give shots back on the easiest holes
  });
  return round.holeNums.map((h) => byPlanned[planned.indexOf(h)]);
}

function stablefordPoints(gross, par, strokes) {
  if (!gross) return null;
  return Math.max(0, par + strokes - gross + 2);
}

function playerSummary(r, pi) {
  const strokes = strokeAllocation(r, r.players[pi].ph || 0);
  const perHole = r.holeNums.map((h, k) => {
    const par = r.course.holes[h - 1].par;
    const gross = r.scores[pi][k] || 0;
    return { hole: h, par, si: r.course.holes[h - 1].si, gross, strokes: strokes[k], pts: stablefordPoints(gross, par, strokes[k]) };
  });
  const played = perHole.filter((h) => h.gross > 0);
  return {
    perHole,
    played: played.length,
    gross: sum(played.map((h) => h.gross)),
    pts: sum(played.map((h) => h.pts)),
    toPar: sum(played.map((h) => h.gross - h.par)),
  };
}

/* Holes won outright on lowest net strokes (strokes minus shots received), like match play; lowest strokes in a quick round.
   Not Stableford points, because those stop at 0 and would tie a 12 with an 8. Ties are halved. */
function holesWon(r) {
  const won = r.players.map(() => 0);
  if (r.players.length < 2) return won;
  const sums = r.players.map((_, pi) => playerSummary(r, pi));
  r.holeNums.forEach((_, k) => {
    const hs = sums.map((sm) => sm.perHole[k]);
    if (hs.some((h) => !h.gross)) return;
    const vals = hs.map((h) => -(h.gross - (r.course.generic ? 0 : h.strokes)));
    const best = Math.max(...vals);
    if (vals.filter((v) => v === best).length === 1) won[vals.indexOf(best)]++;
  });
  return won;
}

function leaderboard(r) {
  const showPts = !r.course.generic;
  const won = holesWon(r);
  const multi = r.players.length > 1;
  const rows = r.players
    .map((p, pi) => ({ p, sm: playerSummary(r, pi), won: won[pi] }))
    .sort((a, b) => (showPts ? b.sm.pts - a.sm.pts : 0) || (a.sm.played && b.sm.played ? a.sm.toPar - b.sm.toPar : 0) || b.won - a.won);
  const holesDone = r.holeNums.filter((_, k) => r.scores.every((s) => s[k] > 0)).length;
  return `
    <section class="board">
      <table>
        <thead><tr><th>Player</th><th>Shots</th>${showPts ? '<th>Points</th>' : ''}${multi ? '<th>Won</th>' : ''}</tr></thead>
        <tbody>
          ${rows
            .map(({ p, sm, won: w }) => `
            <tr style="--pc:${p.color}">
              <th>${esc(p.name)}</th>
              <td><b>${sm.gross || '–'}</b>${sm.played ? `<small>${fmtToPar(sm.toPar)}</small>` : ''}</td>
              ${showPts ? `<td><b>${sm.pts}</b></td>` : ''}
              ${multi ? `<td><b>${w}</b></td>` : ''}
            </tr>`)
            .join('')}
        </tbody>
      </table>
      <div class="board-foot">Thru ${holesDone} of ${r.holeNums.length}${multi ? ` · holes won on ${showPts ? 'net strokes' : 'fewest shots'}, ties halved` : ''}</div>
    </section>`;
}

function scoreClass(gross, par) {
  if (!gross) return '';
  const d = gross - par;
  if (d <= -2) return 's-eagle';
  if (d === -1) return 's-birdie';
  if (d === 0) return 's-par';
  if (d === 1) return 's-bogey';
  return 's-double';
}

function holesLabel(r) {
  if (r.plannedHoles && r.plannedHoles.length !== r.holeNums.length) return `${r.holeNums.length} of ${r.plannedHoles.length} holes`;
  const tenth = r.holesMode === '18' && r.holeNums[0] === 10 ? ' (from 10th)' : '';
  return ({ '18': '18 holes', front: 'Front 9', back: 'Back 9', '9': '9 holes' }[r.holesMode] || r.holeNums.length + ' holes') + tenth;
}

/* ---------- UI state ---------- */

const ui = {
  tab: db.round ? 'play' : 'play',
  playMode: 'hole',
  histMode: 'rounds',
  stats: { holes: '18', course: 'all', player: '' },
  setup: null,
  courseDraft: null,
};

function render() {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
  const views = { play: renderPlay, history: renderHistory, players: renderPlayers, courses: renderCourses };
  const { title, html } = views[ui.tab]();
  document.getElementById('view-title').textContent = title;
  document.getElementById('view').innerHTML = html;
}

function openModal(html) {
  document.getElementById('modal-body').innerHTML = html;
  document.getElementById('modal').classList.add('open');
}

function closeModal() {
  document.getElementById('modal').classList.remove('open');
  ui.courseDraft = null;
}

/* ---------- Play: round setup ---------- */

function defaultSetup() {
  const courseId = db.courses.some((c) => c.id === db.settings.lastCourseId) ? db.settings.lastCourseId : (db.courses[0]?.id || '');
  return {
    courseId,
    holesMode: '18',
    startTee: 1,
    selected: (db.settings.lastPlayers || []).filter((id) => db.players.some((p) => p.id === id)),
    guests: [],
    allowance: db.settings.allowance ?? 95,
  };
}

function renderPlay() {
  if (!db.round) return { title: 'New round', html: renderSetup() };
  return { title: db.round.course.name, html: ui.playMode === 'card' ? renderRoundCard() : renderHole() };
}

function renderSetup() {
  const s = (ui.setup ||= defaultSetup());
  const course = db.courses.find((c) => c.id === s.courseId);
  const n = course ? course.holes.length : 18;
  if (n === 9) s.holesMode = '9';
  else if (s.holesMode === '9') s.holesMode = '18';
  const holeOpts = n === 9 ? [['9', '9 holes']] : [['18', '18 holes'], ['front', 'Front 9'], ['back', 'Back 9']];

  const courseOpts = db.courses
    .map((c) => `<option value="${c.id}" ${c.id === s.courseId ? 'selected' : ''}>${esc(c.name)}${c.tee ? ' (' + esc(c.tee) + ')' : ''}</option>`)
    .join('');

  const playerRows = db.players.length
    ? db.players
        .map((p) => `
        <label class="check-row">
          <input type="checkbox" data-change="setup-player" value="${p.id}" ${s.selected.includes(p.id) ? 'checked' : ''} />
          <span class="check-name">${esc(p.name)}</span>
          <span class="muted">HI ${fmtHi(p.hi)}</span>
        </label>`)
        .join('')
    : '<p class="muted">No saved players yet. Add them in the Players tab, or add a guest below.</p>';

  const guestRows = s.guests
    .map((g, i) => `
      <div class="check-row">
        <span class="check-name">${esc(g.name)} <span class="tag">guest</span></span>
        <span class="muted">HI ${fmtHi(g.hi)}</span>
        <button type="button" class="link-btn" data-action="remove-guest" data-i="${i}">Remove</button>
      </div>`)
    .join('');

  const count = s.selected.length + s.guests.length;

  return `
    <section class="card">
      <h2 class="card-title">Course</h2>
      <select class="input" data-change="setup-course">
        ${courseOpts}
        <option value="" ${!s.courseId ? 'selected' : ''}>Quick round (no course, no Stableford)</option>
      </select>
      ${db.courses.length ? '' : '<p class="muted">Add your courses in the Courses tab to get par, Stroke Index and Stableford points.</p>'}
      <div class="seg">
        ${holeOpts.map(([v, l]) => `<button type="button" class="seg-btn ${s.holesMode === v ? 'active' : ''}" data-action="setup-holes" data-v="${v}">${l}</button>`).join('')}
      </div>
      ${s.holesMode === '18' ? `
      <div class="seg">
        <button type="button" class="seg-btn ${s.startTee !== 10 ? 'active' : ''}" data-action="setup-tee" data-v="1">Start on 1st</button>
        <button type="button" class="seg-btn ${s.startTee === 10 ? 'active' : ''}" data-action="setup-tee" data-v="10">Start on 10th</button>
      </div>` : ''}
    </section>

    <section class="card">
      <h2 class="card-title">Players <span class="muted">(${count}/${MAX_PLAYERS})</span></h2>
      ${playerRows}
      ${guestRows}
      <button type="button" class="btn btn-ghost" data-action="add-guest">+ Add guest</button>
    </section>

    <section class="card">
      <h2 class="card-title">Handicap allowance</h2>
      <div class="inline-field">
        <input class="input input-narrow" type="number" min="0" max="100" step="5" value="${s.allowance}" data-change="setup-allowance" />
        <span class="muted">% of course handicap (95% is standard for individual Stableford)</span>
      </div>
    </section>

    <button type="button" class="btn btn-primary btn-block" data-action="start-round" ${count ? '' : 'disabled'}>Start round</button>
  `;
}

function startRound() {
  const s = ui.setup;
  const course = db.courses.find((c) => c.id === s.courseId);
  const snap = course
    ? { name: course.name, tee: course.tee || '', rating: course.rating, slope: course.slope, holes: course.holes.map((h) => ({ ...h })) }
    : genericCourse();
  let holeNums = s.holesMode === 'front' ? range(1, 9) : s.holesMode === 'back' ? range(10, 18) : range(1, snap.holes.length);
  if (s.holesMode === '18' && s.startTee === 10) holeNums = [...range(10, 18), ...range(1, 9)];
  const chosen = [
    ...s.selected.map((id) => db.players.find((p) => p.id === id)).filter(Boolean).map((p) => ({ pid: p.id, name: p.name, hi: p.hi })),
    ...s.guests.map((g) => ({ pid: null, name: g.name, hi: g.hi })),
  ];
  if (!chosen.length) return;
  db.round = {
    id: uid(),
    date: new Date().toISOString(),
    courseId: course?.id || null,
    course: snap,
    holesMode: s.holesMode,
    holeNums,
    allowance: s.allowance,
    cur: 0,
    players: chosen.map((p, i) => ({
      ...p,
      color: COLORS[i % COLORS.length],
      ph: snap.generic ? 0 : calcPlayingHcp(p.hi, snap, holeNums.length, s.allowance),
    })),
    scores: chosen.map(() => Array(holeNums.length).fill(0)),
  };
  save('round');
  Object.assign(db.settings, { lastCourseId: s.courseId, lastPlayers: s.selected, allowance: s.allowance });
  save('settings');
  ui.setup = null;
  ui.playMode = 'hole';
  render();
}

/* ---------- Play: hole-by-hole scoring ---------- */

function renderHole() {
  const r = db.round;
  const k = r.cur;
  const hn = r.holeNums[k];
  const hole = r.course.holes[hn - 1];
  const showPts = !r.course.generic;

  const strip = r.holeNums
    .map((h, i) => {
      const done = r.scores.every((s) => s[i] > 0);
      return `<button type="button" class="strip-hole ${i === k ? 'cur' : ''} ${done ? 'done' : ''}" data-action="goto-hole" data-i="${i}">${h}</button>`;
    })
    .join('');

  const rows = r.players
    .map((p, pi) => {
      const sm = playerSummary(r, pi);
      const h = sm.perHole[k];
      const dots = h.strokes > 0 ? '•'.repeat(h.strokes) : h.strokes < 0 ? '−' + Math.abs(h.strokes) : '';
      return `
      <div class="prow" style="--pc:${p.color}">
        <div class="prow-info">
          <div class="prow-name">${esc(p.name)}${dots ? ` <span class="shots" title="Shots received">${dots}</span>` : ''}</div>
          <div class="prow-sub">${showPts ? (h.strokes > 0 ? `Gets ${h.strokes} shot${h.strokes > 1 ? 's' : ''}` : h.strokes < 0 ? `Gives ${-h.strokes} shot${h.strokes < -1 ? 's' : ''}` : 'No shots') : '&nbsp;'}</div>
        </div>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="score" data-p="${pi}" data-d="-1" aria-label="One less shot for ${esc(p.name)}">−</button>
          ${h.gross
            ? `<button type="button" class="step-val ${scoreClass(h.gross, h.par)}" data-action="clear-score" data-p="${pi}" aria-label="${h.gross} shots entered for ${esc(p.name)}; hold to clear">${h.gross}</button>`
            : `<button type="button" class="step-val provisional" data-action="score" data-p="${pi}" data-d="0" aria-label="Accept ${h.par + h.strokes} for ${esc(p.name)}">${h.par + h.strokes}</button>`}
          <button type="button" class="step-btn" data-action="score" data-p="${pi}" data-d="1" aria-label="One more shot for ${esc(p.name)}">+</button>
        </div>
        ${showPts ? `<div class="prow-pts"><b>${h.pts ?? '–'}</b><small>pts</small></div>` : ''}
      </div>`;
    })
    .join('');

  return `
    <div class="strip">${strip}</div>
    <section class="hole-hero">
      <button type="button" class="hero-nav" data-action="goto-hole" data-i="${k - 1}" ${k === 0 ? 'disabled' : ''} aria-label="Previous hole">‹</button>
      <div class="hero-main">
        <div class="hero-label">Hole</div>
        <div class="hero-num">${hn}</div>
        <div class="hero-meta">${r.course.generic ? holesLabel(r) : `Par ${hole.par} · SI ${hole.si}`}</div>
      </div>
      <button type="button" class="hero-nav" data-action="goto-hole" data-i="${k + 1}" ${k === r.holeNums.length - 1 ? 'disabled' : ''} aria-label="Next hole">›</button>
    </section>
    <section class="prows">${rows}</section>
    ${leaderboard(r)}
    <p class="hint">Grey numbers are net par (par + shots) and don't count yet. Tap the number to accept it, or use − / + to enter a different score. Long-press an entered score to clear it.</p>
    <div class="action-grid">
      <button type="button" class="btn btn-ghost" data-action="play-mode" data-v="card">Scorecard</button>
      <button type="button" class="btn btn-ghost" data-action="edit-hcps">Handicaps</button>
      <button type="button" class="btn btn-primary" data-action="finish-round">Finish round</button>
      <button type="button" class="btn btn-danger-ghost" data-action="abandon-round">Abandon (discard)</button>
    </div>
  `;
}

function renderRoundCard() {
  return `
    <div class="seg">
      <button type="button" class="seg-btn" data-action="play-mode" data-v="hole">Hole view</button>
      <button type="button" class="seg-btn active">Scorecard</button>
    </div>
    ${leaderboard(db.round)}
    ${scorecardTable(db.round, true)}
    <div class="action-grid">
      <button type="button" class="btn btn-ghost" data-action="edit-hcps">Handicaps</button>
      <button type="button" class="btn btn-primary" data-action="finish-round">Finish round</button>
    </div>
  `;
}

function scorecardTable(r, clickable) {
  const showPts = !r.course.generic;
  const sums = r.players.map((_, pi) => playerSummary(r, pi));
  const n = r.holeNums.length;

  const totalRow = (label, ks, cls) => {
    const par = sum(ks.map((k) => r.course.holes[r.holeNums[k] - 1].par));
    const cells = sums
      .map((sm) => {
        const hs = ks.map((k) => sm.perHole[k]);
        const g = sum(hs.map((h) => h.gross));
        const p = sum(hs.map((h) => h.pts || 0));
        return `<td>${g || '–'}${showPts ? `<small>${p}</small>` : ''}</td>`;
      })
      .join('');
    return `<tr class="${cls}"><th>${label}</th><td>${par}</td>${showPts ? '<td></td>' : ''}${cells}</tr>`;
  };

  const ks = range(0, n - 1).sort((a, b) => r.holeNums[a] - r.holeNums[b]);
  const outKs = ks.filter((k) => r.holeNums[k] <= 9);
  const inKs = ks.filter((k) => r.holeNums[k] >= 10);
  const split = outKs.length && inKs.length;
  let body = '';
  for (const k of ks) {
    const hn = r.holeNums[k];
    const hole = r.course.holes[hn - 1];
    const cells = sums
      .map((sm) => {
        const h = sm.perHole[k];
        return `<td><span class="sc ${scoreClass(h.gross, h.par)}">${h.gross || '–'}</span>${showPts ? `<small>${h.pts ?? ''}</small>` : ''}</td>`;
      })
      .join('');
    body += `<tr ${clickable ? `data-action="goto-hole-card" data-i="${k}"` : ''}><th>${hn}</th><td>${hole.par}</td>${showPts ? `<td class="muted">${hole.si}</td>` : ''}${cells}</tr>`;
    if (split && k === outKs[outKs.length - 1]) body += totalRow('Out', outKs, 'sub');
  }
  if (split) body += totalRow('In', inKs, 'sub');
  body += totalRow('Total', range(0, n - 1), 'total');

  const head = r.players.map((p) => `<th style="--pc:${p.color}" class="pcol">${esc(p.name)}<small>PH ${p.ph}</small></th>`).join('');

  return `
    <div class="table-wrap">
      <table class="scorecard">
        <thead><tr><th>Hole</th><th>Par</th>${showPts ? '<th>SI</th>' : ''}${head}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    ${showPts ? '<p class="hint">Big number: strokes. Small number: Stableford points.</p>' : ''}
  `;
}

/* Unentered holes show net par (par + shots received) in grey; tapping it accepts it, − / + enter one less / more. */
function adjustScore(pi, delta) {
  const r = db.round;
  const k = r.cur;
  const par = r.course.holes[r.holeNums[k] - 1].par;
  const netPar = par + strokeAllocation(r, r.players[pi].ph || 0)[k];
  const g = r.scores[pi][k] || netPar;
  r.scores[pi][k] = Math.max(1, Math.min(20, g + delta));
  save('round');
  render();
}

function editHandicapsModal() {
  const r = db.round;
  openModal(`
    <h2 class="modal-title">Playing handicaps</h2>
    <p class="muted">Worked out from each player's Handicap Index (HI), the course rating and slope, and the ${r.allowance}% allowance. Change them here if needed.</p>
    ${r.players
      .map((p, i) => `
      <label class="field-row">
        <span>${esc(p.name)} <span class="muted">HI ${fmtHi(p.hi)}</span></span>
        <input class="input input-narrow" type="number" step="1" value="${p.ph}" data-ph="${i}" />
      </label>`)
      .join('')}
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
      <button type="button" class="btn btn-primary" data-action="save-hcps">Save</button>
    </div>
  `);
}

function finishRound() {
  const r = db.round;
  const played = r.holeNums.map((_, k) => k).filter((k) => r.scores.some((s) => s[k] > 0));
  if (!played.length) return alert('No scores entered yet. Use Abandon to throw this round away.');
  const n = r.holeNums.length;
  const gaps = played.some((k) => r.scores.some((s) => !s[k]));
  let msg = 'Finish and save this round?';
  if (played.length < n) msg = `Finish after ${played.length} of ${n} holes? Holes nobody played are left off the card.`;
  else if (gaps) msg = 'Some players have holes with no score. Finish and save anyway?';
  if (!confirm(msg)) return;
  if (played.length < n) {
    r.plannedHoles = r.holeNums.slice();
    r.holeNums = played.map((k) => r.holeNums[k]);
    r.scores = r.scores.map((s) => played.map((k) => s[k]));
  }
  r.finishedAt = new Date().toISOString();
  delete r.cur;
  db.history.push(r);
  save('history');
  db.round = null;
  save('round');
  ui.tab = 'history';
  ui.histMode = 'rounds';
  render();
  openRoundDetail(r.id);
}

/* ---------- History & stats ---------- */

function renderHistory() {
  const seg = `
    <div class="seg">
      <button type="button" class="seg-btn ${ui.histMode === 'rounds' ? 'active' : ''}" data-action="hist-mode" data-v="rounds">Rounds</button>
      <button type="button" class="seg-btn ${ui.histMode === 'stats' ? 'active' : ''}" data-action="hist-mode" data-v="stats">Stats &amp; compare</button>
    </div>`;
  return { title: 'History', html: seg + (ui.histMode === 'stats' ? renderStats() : renderRoundList()) };
}

function renderRoundList() {
  const rounds = [...db.history].sort((a, b) => b.date.localeCompare(a.date));
  const list = rounds.length
    ? rounds
        .map((r) => {
          const showPts = !r.course.generic;
          const won = holesWon(r);
          const players = r.players
            .map((p, pi) => {
              const sm = playerSummary(r, pi);
              return `<span class="chip" style="--pc:${p.color}">${esc(p.name)} <b>${sm.gross}</b>${showPts ? ` · ${sm.pts} pts` : ''}${r.players.length > 1 ? ` · won ${won[pi]}` : ''}</span>`;
            })
            .join('');
          return `
          <button type="button" class="round-item" data-action="round-detail" data-id="${r.id}">
            <div class="round-item-head"><b>${esc(r.course.name)}</b><span class="muted">${fmtDate(r.date)}</span></div>
            <div class="muted">${holesLabel(r)}</div>
            <div class="chips">${players}</div>
          </button>`;
        })
        .join('')
    : '<p class="muted empty">No finished rounds yet. Finished rounds are saved here for tracking and comparison.</p>';

  return `
    ${list}
    <section class="card">
      <h2 class="card-title">Your data</h2>
      <p class="muted">Everything is stored on this phone only. Make a backup now and then, or to move to a new phone.</p>
      <div class="action-grid">
        <button type="button" class="btn btn-ghost" data-action="export-all-csv" ${db.history.length ? '' : 'disabled'}>All rounds (CSV)</button>
        <button type="button" class="btn btn-ghost" data-action="backup">Backup</button>
        <button type="button" class="btn btn-ghost" data-action="restore">Restore backup</button>
      </div>
    </section>
  `;
}

function openRoundDetail(id) {
  const r = db.history.find((x) => x.id === id);
  if (!r) return;
  openModal(`
    <h2 class="modal-title">${esc(r.course.name)}</h2>
    <p class="muted">${fmtDate(r.date)} · ${holesLabel(r)}${r.course.tee ? ' · ' + esc(r.course.tee) + ' tees' : ''}</p>
    ${leaderboard(r)}
    ${scorecardTable(r, false)}
    <label class="field">
      <span>Email to</span>
      <input class="input" type="email" id="email-to" placeholder="you@example.com" value="${esc(db.settings.email)}" />
    </label>
    <div class="action-grid">
      <button type="button" class="btn btn-primary btn-span" data-action="share-round" data-id="${r.id}">Share round with the group</button>
      <button type="button" class="btn btn-ghost" data-action="email-round" data-id="${r.id}">Email CSV</button>
      <button type="button" class="btn btn-ghost" data-action="download-round" data-id="${r.id}">Download CSV</button>
      <button type="button" class="btn btn-danger-ghost" data-action="delete-round" data-id="${r.id}">Delete round</button>
      <button type="button" class="btn btn-ghost" data-action="close-modal">Close</button>
    </div>
  `);
}

const playerKey = (p) => p.pid || 'n:' + p.name.trim().toLowerCase();

function computeStats() {
  const f = ui.stats;
  const rounds = db.history
    .filter((r) => (f.holes === '18' ? r.holeNums.length === 18 : r.holeNums.length === 9))
    .filter((r) => f.course === 'all' || r.courseId === f.course)
    .sort((a, b) => a.date.localeCompare(b.date));
  const map = new Map();
  for (const r of rounds) {
    r.players.forEach((p, pi) => {
      const key = playerKey(p);
      let s = map.get(key);
      if (!s) {
        s = { key, name: p.name, rounds: [], dist: { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0 }, parType: { 3: [0, 0], 4: [0, 0], 5: [0, 0] } };
        map.set(key, s);
      }
      const current = p.pid && db.players.find((x) => x.id === p.pid);
      s.name = current ? current.name : p.name;
      const sm = playerSummary(r, pi);
      const complete = sm.played === r.holeNums.length;
      s.rounds.push({ date: r.date, gross: complete ? sm.gross : null, pts: r.course.generic ? null : sm.pts, ph: p.ph });
      if (!r.course.generic) {
        sm.perHole.forEach((h) => {
          if (!h.gross) return;
          const d = h.gross - h.par;
          s.dist[d <= -2 ? 'eagle' : d === -1 ? 'birdie' : d === 0 ? 'par' : d === 1 ? 'bogey' : 'double']++;
          const pt = s.parType[h.par];
          if (pt) { pt[0] += h.gross; pt[1]++; }
        });
      }
    });
  }
  for (const s of map.values()) {
    const pts = s.rounds.map((x) => x.pts).filter((x) => x !== null);
    const gross = s.rounds.map((x) => x.gross).filter((x) => x !== null);
    s.avgPts = pts.length ? sum(pts) / pts.length : null;
    s.bestPts = pts.length ? Math.max(...pts) : null;
    s.avgGross = gross.length ? sum(gross) / gross.length : null;
    s.bestGross = gross.length ? Math.min(...gross) : null;
  }
  return [...map.values()].sort((a, b) => (b.avgPts ?? -1) - (a.avgPts ?? -1));
}

function renderStats() {
  const f = ui.stats;
  const stats = computeStats();
  const courseOpts = db.courses.map((c) => `<option value="${c.id}" ${f.course === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const filters = `
    <section class="card filters">
      <div class="seg">
        <button type="button" class="seg-btn ${f.holes === '18' ? 'active' : ''}" data-action="stats-holes" data-v="18">18-hole rounds</button>
        <button type="button" class="seg-btn ${f.holes === '9' ? 'active' : ''}" data-action="stats-holes" data-v="9">9-hole rounds</button>
      </div>
      <select class="input" data-change="stats-course">
        <option value="all">All courses</option>${courseOpts}
      </select>
    </section>`;

  if (!stats.length) return filters + '<p class="muted empty">No rounds match these filters yet.</p>';

  const d1 = (x) => (x === null ? '–' : x.toFixed(1));
  const table = `
    <section class="card">
      <h2 class="card-title">Comparison</h2>
      <div class="table-wrap">
        <table class="stats-table">
          <thead><tr><th>Player</th><th>Rnds</th><th>Points<small>avg / best</small></th><th>Gross<small>avg / best</small></th></tr></thead>
          <tbody>
            ${stats
              .map((s) => `<tr class="${s.key === f.player ? 'sel' : ''}" data-action="stats-player" data-k="${esc(s.key)}"><th>${esc(s.name)}</th><td>${s.rounds.length}</td><td>${d1(s.avgPts)} / <b>${s.bestPts ?? '–'}</b></td><td>${d1(s.avgGross)} / <b>${s.bestGross ?? '–'}</b></td></tr>`)
              .join('')}
          </tbody>
        </table>
      </div>
      <p class="hint">Tap a player for their trend and breakdown.</p>
    </section>`;

  const sel = stats.find((s) => s.key === f.player) || stats[0];
  return filters + table + renderPlayerDetail(sel);
}

function renderPlayerDetail(s) {
  const pts = s.rounds.filter((r) => r.pts !== null).map((r) => ({ date: r.date, v: r.pts }));
  const gross = s.rounds.filter((r) => r.gross !== null).map((r) => ({ date: r.date, v: r.gross }));
  const totalHoles = sum(Object.values(s.dist));
  const distRows = totalHoles
    ? [['eagle', 'Eagle or better'], ['birdie', 'Birdie'], ['par', 'Par'], ['bogey', 'Bogey'], ['double', 'Double bogey +']]
        .map(([k, l]) => {
          const pc = (100 * s.dist[k]) / totalHoles;
          return `<div class="bar-row"><span>${l}</span><div class="bar"><div class="bar-fill s-${k}" style="width:${pc}%"></div></div><span>${pc.toFixed(0)}%</span></div>`;
        })
        .join('')
    : '';
  const parRows = [3, 4, 5]
    .filter((p) => s.parType[p][1])
    .map((p) => {
      const avg = s.parType[p][0] / s.parType[p][1];
      return `<div class="kv"><span>Par ${p}s</span><b>${avg.toFixed(2)}</b><span class="muted">${(avg - p > 0 ? '+' : '') + (avg - p).toFixed(2)}</span></div>`;
    })
    .join('');

  return `
    <section class="card">
      <h2 class="card-title">${esc(s.name)}</h2>
      ${pts.length > 1 ? `<h3 class="sub-title">Stableford points</h3>${trendChart(pts, false)}` : ''}
      ${gross.length > 1 ? `<h3 class="sub-title">Gross score</h3>${trendChart(gross, true)}` : ''}
      ${pts.length <= 1 && gross.length <= 1 ? '<p class="muted">Play another round to see a trend.</p>' : ''}
      ${parRows ? `<h3 class="sub-title">Average score by par</h3>${parRows}` : ''}
      ${distRows ? `<h3 class="sub-title">Scoring spread</h3>${distRows}` : ''}
    </section>`;
}

function trendChart(points, lowerIsBetter) {
  const data = points.slice(-20);
  const W = 320, H = 130, P = 26;
  const vals = data.map((d) => d.v);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= 2; hi += 2; }
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, data.length - 1);
  const y = (v) => H - P + 6 - ((v - lo) * (H - 2 * P)) / (hi - lo);
  const line = data.map((d, i) => `${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join(' ');
  const avg = sum(vals) / vals.length;
  const best = lowerIsBetter ? Math.min(...vals) : Math.max(...vals);
  return `
    <svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Trend over last ${data.length} rounds">
      <line x1="${P}" x2="${W - P}" y1="${y(avg)}" y2="${y(avg)}" class="trend-avg" />
      <text x="${W - P + 3}" y="${y(avg) + 4}" class="trend-lbl">avg</text>
      <text x="2" y="${y(hi) + 4}" class="trend-lbl">${hi}</text>
      <text x="2" y="${y(lo) + 4}" class="trend-lbl">${lo}</text>
      <polyline points="${line}" class="trend-line" />
      ${data.map((d, i) => `<circle cx="${x(i)}" cy="${y(d.v)}" r="${d.v === best ? 5 : 3.5}" class="${d.v === best ? 'trend-best' : 'trend-dot'}"><title>${fmtDate(d.date)}: ${d.v}</title></circle>`).join('')}
    </svg>`;
}

/* ---------- CSV, backup ---------- */

function roundCsv(r) {
  const header = ['Date', 'Course', 'Hole', 'Par', 'SI', 'Player', 'Playing handicap', 'Strokes', 'Shots received', 'Stableford points'];
  const rows = [header];
  r.players.forEach((p, pi) => {
    playerSummary(r, pi).perHole.forEach((h) => {
      rows.push([r.date.slice(0, 10), r.course.name, h.hole, h.par, h.si, p.name, p.ph, h.gross || '', h.strokes, r.course.generic ? '' : h.pts ?? '']);
    });
  });
  return rows;
}

const toCsv = (rows) => rows.map((row) => row.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n');

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function restoreBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data.history) || !Array.isArray(data.players) || !Array.isArray(data.courses)) throw new Error('bad');
      if (!confirm(`Restore ${data.history.length} rounds, ${data.players.length} players and ${data.courses.length} courses? This replaces what is on this phone.`)) return;
      db.players = data.players;
      db.courses = data.courses;
      db.history = data.history;
      if (data.settings) db.settings = Object.assign(db.settings, data.settings);
      ['players', 'courses', 'history', 'settings'].forEach(save);
      render();
    } catch (_) {
      alert('That file is not a Golf Score backup.');
    }
  };
  reader.readAsText(file);
}

/* ---------- Sharing rounds by link ----------
   The round is packed into the link itself (after #r=), so no server is needed. */

async function packRound(r) {
  const data = {
    v: 1, id: r.id, d: r.date, f: r.finishedAt,
    c: { n: r.course.name, t: r.course.tee || '', r: r.course.rating ?? null, s: r.course.slope ?? null, g: r.course.generic ? 1 : 0,
         h: r.course.holes.map((h) => [h.par, h.si]) },
    m: r.holesMode, hn: r.holeNums, pl: r.plannedHoles || null, a: r.allowance,
    p: r.players.map((p) => [p.name, p.hi ?? null, p.ph]),
    s: r.scores,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let out = 'j', buf = bytes;
  if (window.CompressionStream) {
    buf = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    out = 'z';
  }
  let bin = '';
  buf.forEach((b) => (bin += String.fromCharCode(b)));
  return out + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function unpackRound(code) {
  const kind = code[0];
  const b64 = code.slice(1).replace(/-/g, '+').replace(/_/g, '/');
  let bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (kind === 'z') bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const d = JSON.parse(new TextDecoder().decode(bytes));
  const course = { name: d.c.n, tee: d.c.t, rating: d.c.r, slope: d.c.s, holes: d.c.h.map(([par, si]) => ({ par, si })) };
  if (d.c.g) course.generic = true;
  const local = db.courses.find((c) => c.name === course.name && (c.tee || '') === course.tee);
  const r = {
    id: d.id, date: d.d, finishedAt: d.f, courseId: local?.id || null, course,
    holesMode: d.m, holeNums: d.hn, allowance: d.a,
    players: d.p.map(([name, hi, ph], i) => ({
      pid: db.players.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())?.id || null,
      name, hi, ph, color: COLORS[i % COLORS.length],
    })),
    scores: d.s,
  };
  if (d.pl) r.plannedHoles = d.pl;
  return r;
}

async function shareRound(id) {
  const r = db.history.find((x) => x.id === id);
  if (!r) return;
  const url = location.origin + location.pathname + '#r=' + (await packRound(r));
  const lines = r.players.map((p, pi) => {
    const sm = playerSummary(r, pi);
    return `${p.name} ${sm.gross}${r.course.generic ? '' : ` (${sm.pts} pts)`}`;
  });
  const text = `⛳ ${r.course.name}, ${fmtDate(r.date)}\n${lines.join(', ')}\nTap to add it to your Golf Score history:`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Golf round', text, url }); } catch (_) { /* cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(text + '\n' + url);
    alert('Link copied. Paste it into WhatsApp or a text message.');
  } catch (_) {
    prompt('Copy this link and send it:', url);
  }
}

async function importFromLink() {
  const m = location.hash.match(/^#r=([\w-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  let r;
  try {
    r = await unpackRound(m[1]);
  } catch (_) {
    alert('That round link looks broken. Ask for it to be sent again.');
    return;
  }
  ui.tab = 'history';
  ui.histMode = 'rounds';
  if (db.history.some((x) => x.id === r.id)) {
    render();
    openRoundDetail(r.id);
    return;
  }
  const who = r.players.map((p) => p.name).join(', ');
  if (!confirm(`Add this round to your history?\n\n${r.course.name}, ${fmtDate(r.date)}\n${who}`)) { render(); return; }
  db.history.push(r);
  save('history');
  render();
  openRoundDetail(r.id);
}

/* ---------- Players ---------- */

function renderPlayers() {
  const list = db.players.length
    ? db.players
        .map((p) => `
        <button type="button" class="list-item" data-action="edit-player" data-id="${p.id}">
          <span>${esc(p.name)}</span><span class="muted">HI ${fmtHi(p.hi)}</span>
        </button>`)
        .join('')
    : '<p class="muted empty">Save the people you play with, so you can pick them when starting a round.</p>';
  return {
    title: 'Players',
    html: `${list}<button type="button" class="btn btn-primary btn-block" data-action="edit-player">+ Add player</button>`,
  };
}

function playerModal(p, isGuest) {
  openModal(`
    <h2 class="modal-title">${isGuest ? 'Add guest' : p ? 'Edit player' : 'New player'}</h2>
    <label class="field"><span>Name</span><input class="input" id="pf-name" value="${esc(p?.name)}" autocomplete="off" /></label>
    <label class="field"><span>Handicap Index (HI)</span><input class="input" id="pf-hi" type="number" step="0.1" value="${p ? p.hi ?? '' : DEFAULT_HI}" placeholder="e.g. 18.4 (use a minus for plus handicaps)" /></label>
    <div class="modal-actions">
      ${p && !isGuest ? `<button type="button" class="btn btn-danger-ghost" data-action="delete-player" data-id="${p.id}">Delete</button>` : ''}
      <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
      <button type="button" class="btn btn-primary" data-action="save-player" data-id="${p?.id || ''}" data-guest="${isGuest ? 1 : ''}">Save</button>
    </div>
  `);
  setTimeout(() => document.getElementById('pf-name')?.focus(), 50);
}

function readPlayerForm() {
  const name = document.getElementById('pf-name').value.trim();
  const hiRaw = document.getElementById('pf-hi').value.trim();
  const hi = hiRaw === '' ? null : Math.round(parseFloat(hiRaw) * 10) / 10;
  if (!name) { alert('Please enter a name.'); return null; }
  if (hi !== null && (isNaN(hi) || hi < -10 || hi > 54)) { alert('Handicap Index must be between +10 and 54.'); return null; }
  return { name, hi };
}

/* ---------- Courses ---------- */

function renderCourses() {
  const list = db.courses.length
    ? db.courses
        .map((c) => `
        <button type="button" class="list-item" data-action="edit-course" data-id="${c.id}">
          <span>${esc(c.name)}${c.tee ? ` <span class="muted">(${esc(c.tee)})</span>` : ''}</span>
          <span class="muted">${c.holes.length} holes · par ${sum(c.holes.map((h) => h.par))}</span>
        </button>`)
        .join('')
    : '<p class="muted empty">Add a course once with its par and Stroke Index (SI) for each hole, from the scorecard. Stableford points are worked out from these.</p>';
  return {
    title: 'Courses',
    html: `${list}<button type="button" class="btn btn-primary btn-block" data-action="edit-course">+ Add course</button>`,
  };
}

function courseModal() {
  const c = ui.courseDraft;
  const rows = c.holes
    .map((h, i) => `
      <tr>
        <th>${i + 1}</th>
        <td><select class="input input-cell" data-cf="par" data-i="${i}">${[3, 4, 5, 6].map((p) => `<option ${p === h.par ? 'selected' : ''}>${p}</option>`).join('')}</select></td>
        <td><input class="input input-cell" type="number" min="1" max="${c.holes.length}" inputmode="numeric" data-cf="si" data-i="${i}" value="${h.si ?? ''}" /></td>
      </tr>`)
    .join('');
  openModal(`
    <h2 class="modal-title">${c.id ? 'Edit course' : 'New course'}</h2>
    <label class="field"><span>Course name</span><input class="input" id="cf-name" value="${esc(c.name)}" /></label>
    <div class="field-grid">
      <label class="field"><span>Tees</span><input class="input" id="cf-tee" value="${esc(c.tee)}" placeholder="e.g. Yellow" /></label>
      <label class="field"><span>Holes</span>
        <select class="input" id="cf-holes" data-change="course-holes"><option ${c.holes.length === 18 ? 'selected' : ''}>18</option><option ${c.holes.length === 9 ? 'selected' : ''}>9</option></select>
      </label>
      <label class="field"><span>Course rating</span><input class="input" id="cf-rating" type="number" step="0.1" value="${c.rating ?? ''}" placeholder="optional" /></label>
      <label class="field"><span>Slope</span><input class="input" id="cf-slope" type="number" step="1" value="${c.slope ?? ''}" placeholder="optional" /></label>
    </div>
    <p class="hint">Rating and slope are on the scorecard. Without them, the handicap is used as it is.</p>
    <div class="table-wrap course-grid">
      <table class="scorecard"><thead><tr><th>Hole</th><th>Par</th><th>SI</th></tr></thead><tbody>${rows}</tbody></table>
    </div>
    <p class="muted" id="cf-total">Par ${sum(c.holes.map((h) => h.par))}</p>
    <div class="modal-actions">
      ${c.id ? `<button type="button" class="btn btn-danger-ghost" data-action="delete-course" data-id="${c.id}">Delete</button>` : ''}
      <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
      <button type="button" class="btn btn-primary" data-action="save-course">Save</button>
    </div>
  `);
}

function readCourseForm() {
  const c = ui.courseDraft;
  c.name = document.getElementById('cf-name').value.trim();
  c.tee = document.getElementById('cf-tee').value.trim();
  const rating = parseFloat(document.getElementById('cf-rating').value);
  const slope = parseInt(document.getElementById('cf-slope').value, 10);
  c.rating = isNaN(rating) ? null : rating;
  c.slope = isNaN(slope) ? null : slope;
  document.querySelectorAll('[data-cf]').forEach((el) => {
    const h = c.holes[+el.dataset.i];
    if (!h) return;
    const v = parseInt(el.value, 10);
    h[el.dataset.cf] = isNaN(v) ? null : v;
  });
  return c;
}

function saveCourse() {
  const c = readCourseForm();
  const n = c.holes.length;
  if (!c.name) return alert('Please enter a course name.');
  const sis = c.holes.map((h) => h.si);
  const ok = sis.every((s) => Number.isInteger(s) && s >= 1 && s <= n) && new Set(sis).size === n;
  if (!ok) return alert(`Each hole needs a different Stroke Index from 1 to ${n}.`);
  if (c.slope !== null && (c.slope < 55 || c.slope > 155)) return alert('Slope should be between 55 and 155.');
  const clean = { id: c.id || uid(), name: c.name, tee: c.tee, rating: c.rating, slope: c.slope, holes: c.holes.map((h) => ({ par: h.par, si: h.si })) };
  const i = db.courses.findIndex((x) => x.id === clean.id);
  if (i >= 0) db.courses[i] = clean;
  else db.courses.push(clean);
  save('courses');
  if (ui.setup && !ui.setup.courseId) ui.setup.courseId = clean.id;
  closeModal();
  render();
}

/* ---------- Event wiring ---------- */

const actions = {
  tab: (d) => { ui.tab = d.tab; render(); window.scrollTo(0, 0); },
  'close-modal': () => closeModal(),

  // setup
  'setup-holes': (d) => { ui.setup.holesMode = d.v; render(); },
  'setup-tee': (d) => { ui.setup.startTee = +d.v; render(); },
  'add-guest': () => {
    if (ui.setup.selected.length + ui.setup.guests.length >= MAX_PLAYERS) return alert(`Up to ${MAX_PLAYERS} players per round.`);
    playerModal(null, true);
  },
  'remove-guest': (d) => { ui.setup.guests.splice(+d.i, 1); render(); },
  'start-round': () => startRound(),

  // round
  score: (d) => adjustScore(+d.p, +d.d),
  'clear-score': () => {},
  'goto-hole': (d) => {
    const i = +d.i;
    if (i < 0 || i >= db.round.holeNums.length) return;
    db.round.cur = i;
    save('round');
    render();
  },
  'goto-hole-card': (d) => { db.round.cur = +d.i; ui.playMode = 'hole'; save('round'); render(); },
  'play-mode': (d) => { ui.playMode = d.v; render(); },
  'edit-hcps': () => editHandicapsModal(),
  'save-hcps': () => {
    document.querySelectorAll('[data-ph]').forEach((el) => {
      const v = parseInt(el.value, 10);
      if (!isNaN(v)) db.round.players[+el.dataset.ph].ph = v;
    });
    save('round');
    closeModal();
    render();
  },
  'finish-round': () => finishRound(),
  'abandon-round': () => {
    if (!confirm('Abandon this round? Its scores will be thrown away.')) return;
    db.round = null;
    save('round');
    render();
  },

  // history
  'hist-mode': (d) => { ui.histMode = d.v; render(); },
  'round-detail': (d) => openRoundDetail(d.id),
  'share-round': (d) => shareRound(d.id),
  'delete-round': (d) => {
    if (!confirm('Delete this round from your history? This cannot be undone.')) return;
    db.history = db.history.filter((r) => r.id !== d.id);
    save('history');
    closeModal();
    render();
  },
  'download-round': (d) => {
    const r = db.history.find((x) => x.id === d.id);
    download(`golf-${r.date.slice(0, 10)}-${r.course.name.replace(/[^\w]+/g, '-')}.csv`, toCsv(roundCsv(r)), 'text/csv;charset=utf-8');
  },
  'email-round': (d) => {
    const r = db.history.find((x) => x.id === d.id);
    const email = document.getElementById('email-to').value.trim();
    if (!email) return alert('Please enter an email address.');
    db.settings.email = email;
    save('settings');
    const lines = r.players.map((p, pi) => {
      const sm = playerSummary(r, pi);
      return `${p.name}: ${sm.gross} strokes${r.course.generic ? '' : `, ${sm.pts} Stableford points`}${r.players.length > 1 ? `, ${holesWon(r)[pi]} holes won` : ''}`;
    });
    const body = `${r.course.name}, ${fmtDate(r.date)} (${holesLabel(r)})\n\n${lines.join('\n')}\n\n${toCsv(roundCsv(r))}`;
    window.location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Golf round: ' + r.course.name)}&body=${encodeURIComponent(body)}`;
  },
  'export-all-csv': () => {
    const rows = [];
    [...db.history].sort((a, b) => a.date.localeCompare(b.date)).forEach((r, i) => rows.push(...roundCsv(r).slice(i ? 1 : 0)));
    download(`golf-all-rounds-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
  },
  backup: () => {
    const data = { app: 'golf-score-tracker', version: 2, exported: new Date().toISOString(), players: db.players, courses: db.courses, history: db.history, settings: db.settings };
    download(`golf-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1), 'application/json');
  },
  restore: () => document.getElementById('restore-file').click(),
  'stats-holes': (d) => { ui.stats.holes = d.v; render(); },
  'stats-player': (d) => { ui.stats.player = d.k; render(); },

  // players
  'edit-player': (d) => playerModal(db.players.find((p) => p.id === d.id), false),
  'save-player': (d) => {
    const v = readPlayerForm();
    if (!v) return;
    if (d.guest) {
      ui.setup.guests.push(v);
    } else if (d.id) {
      Object.assign(db.players.find((p) => p.id === d.id), v);
      save('players');
    } else {
      const p = { id: uid(), ...v };
      db.players.push(p);
      save('players');
      if (ui.setup && ui.setup.selected.length + ui.setup.guests.length < MAX_PLAYERS) ui.setup.selected.push(p.id);
    }
    closeModal();
    render();
  },
  'delete-player': (d) => {
    if (!confirm('Delete this player? Their past rounds stay in your history.')) return;
    db.players = db.players.filter((p) => p.id !== d.id);
    save('players');
    if (ui.setup) ui.setup.selected = ui.setup.selected.filter((id) => id !== d.id);
    closeModal();
    render();
  },

  // courses
  'edit-course': (d) => {
    const c = db.courses.find((x) => x.id === d.id);
    ui.courseDraft = c
      ? JSON.parse(JSON.stringify(c))
      : { id: null, name: '', tee: '', rating: null, slope: null, holes: range(1, 18).map(() => ({ par: 4, si: null })) };
    courseModal();
  },
  'save-course': () => saveCourse(),
  'delete-course': (d) => {
    if (!confirm('Delete this course? Past rounds played there are kept.')) return;
    db.courses = db.courses.filter((c) => c.id !== d.id);
    save('courses');
    closeModal();
    render();
  },
};

const changes = {
  'setup-course': (el) => { ui.setup.courseId = el.value; render(); },
  'setup-player': (el) => {
    const s = ui.setup;
    if (el.checked) {
      if (s.selected.length + s.guests.length >= MAX_PLAYERS) { el.checked = false; return alert(`Up to ${MAX_PLAYERS} players per round.`); }
      s.selected.push(el.value);
    } else {
      s.selected = s.selected.filter((id) => id !== el.value);
    }
    render();
  },
  'setup-allowance': (el) => {
    const v = parseInt(el.value, 10);
    ui.setup.allowance = isNaN(v) ? 95 : Math.max(0, Math.min(100, v));
  },
  'stats-course': (el) => { ui.stats.course = el.value; render(); },
  'course-holes': (el) => {
    const c = readCourseForm();
    const n = +el.value;
    if (n === 9) c.holes = c.holes.slice(0, 9).map((h) => ({ ...h, si: h.si && h.si <= 9 ? h.si : null }));
    else while (c.holes.length < 18) c.holes.push({ par: 4, si: null });
    courseModal();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) fn(el.dataset, el);
});

/* Long-press an entered score to clear it back to unentered */
let pressTimer = null;
function clearScore(el) {
  const pi = +el.dataset.p;
  if (!db.round || db.round.scores[pi][db.round.cur] === 0) return;
  db.round.scores[pi][db.round.cur] = 0;
  save('round');
  if (navigator.vibrate) navigator.vibrate(30);
  render();
}
document.addEventListener('contextmenu', (e) => {
  const el = e.target.closest('[data-action="clear-score"]');
  if (el) { e.preventDefault(); clearTimeout(pressTimer); clearScore(el); }
});
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-action="clear-score"]');
  if (el) pressTimer = setTimeout(() => clearScore(el), 650);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => document.addEventListener(t, () => clearTimeout(pressTimer)));

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && changes[el.dataset.change]) changes[el.dataset.change](el);
});

document.addEventListener('input', (e) => {
  if (e.target.dataset?.cf === 'par' || e.target.dataset?.cf === 'si') {
    const total = document.getElementById('cf-total');
    if (total) total.textContent = 'Par ' + sum([...document.querySelectorAll('[data-cf="par"]')].map((s) => +s.value));
  }
});

document.getElementById('restore-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) restoreBackup(file);
  e.target.value = '';
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

migrateLegacy();
seedPresets();
render();
importFromLink();
window.addEventListener('hashchange', importFromLink);
