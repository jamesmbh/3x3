import { connectSmartCube, cubeTimestampLinearFit } from './smartcube.js';
import { SOLVED, applyMove, fromCube, conjugate, multiply, Smoother } from './cube.js';
import { cubeView } from './view.js';
import { STEPS } from './breakdown.js';
import * as history from './history.js';
import { caseTitle, followClear, followTurn } from './library.js';
import * as statsPage from './statspage.js';
import { Listener } from './listen.js';
import * as practicePage from './practicepage.js';
import * as sandboxPage from './sandbox.js';
import { cleanRun } from './drill.js';
import { Cloud } from './cloud.js';
import { CLOUD } from './config.js';
import { holdOf } from './follow.js';
import { flip } from './moves.js';
import { Session, average, best, cleanSolve, format, inspectionPenalty, result } from './solve.js';

const $ = (id) => document.getElementById(id);
// Resting view: yellow on top and orange in front, tilted so the top, front and right faces are visible.
const HOME = multiply(multiply({ x: Math.sin(0.22), y: 0, z: 0, w: Math.cos(0.22) }, { x: 0, y: Math.sin(-0.3), z: 0, w: Math.cos(-0.3) }), { x: Math.SQRT1_2, y: 0, z: -Math.SQRT1_2, w: 0 });

let conn = null, sub = null, state = SOLVED;
// align turns the gyro's own frame into the on-screen one. Dragging corrects it.
let align = HOME, gyro = null;
let connecting = false, stateKnown = false, lastMoveAt = 0, idleTimer = 0, cubes = [];

const view = cubeView($('cube'));
view.show(state);
let readings = []; // the gyro's last second or so
/** How the cube was held just before the turn that came in now, or undefined with the gyro off. */
function heldBefore(previousTurnAt) {
  if (!gyro) return undefined;
  // A wide or M turn has already moved the middle by the time it comes in, so look from before it began.
  const start = Math.max(performance.now() - 300, previousTurnAt), from = readings.filter((r) => r.at <= start).reverse();
  for (const { q } of [...from, ...readings.filter((r) => r.at > start)]) {
    const hold = holdOf(multiply(conjugate(HOME), multiply(align, q)));
    if (hold) return hold;
  }
  return undefined;
}
const pose = () => { view.pose(gyro ? multiply(align, gyro.shown) : align); };
pose();
let lastFrame = 0;
function animate(now) {
  if (!gyro) { lastFrame = 0; return; }
  gyro.step(lastFrame ? Math.min(now - lastFrame, 250) : 16);
  lastFrame = now;
  pose();
  requestAnimationFrame(animate);
}

function rotateView(dx, dy) {
  const spin = (x, y, a) => ({ x: x * Math.sin(a / 2), y: y * Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
  align = multiply(multiply(spin(1, 0, dy), spin(0, 1, dx)), align);
  pose();
}
const stage = $('stage');
let drag = null;
stage.onpointerdown = (e) => {
  if (e.button !== 0 || drag) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  stage.setPointerCapture(e.pointerId);
};
stage.onpointermove = (e) => {
  if (e.pointerId !== drag?.id) return;
  rotateView((e.clientX - drag.x) * 0.01, (e.clientY - drag.y) * 0.01);
  drag.x = e.clientX;
  drag.y = e.clientY;
};
stage.onlostpointercapture = () => { drag = null; };
stage.onkeydown = (e) => {
  const step = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
  if (!step) return;
  e.preventDefault();
  rotateView(...step);
};

function status(text, kind = '') {
  $('status').textContent = text;
  $('status').dataset.kind = kind;
}

// --- Timer ---

// The cube's own clock is steadier than Bluetooth arrival times, but can run slightly fast or slow,
// so fit it to the laptop's clock. Fall back to arrival times if the two disagree.
function timesOf(turns) {
  const since = (list, key) => {
    let latest = 0; // never let a later turn come out earlier
    return list.map((t) => (latest = Math.max(latest, Math.round(t[key] - list[0][key]))));
  };
  const arrival = since(turns, 'timestamp');
  if (turns.length < 10 && turns.some((t) => t.cubeTimestamp == null)) return arrival;
  const cube = since(turns.length < 10 ? turns : cubeTimestampLinearFit(turns.map((t) => ({ ...t }))), 'cubeTimestamp');
  return Math.abs(cube.at(-1) - arrival.at(-1)) < 500 ? cube : arrival;
}

// The same page runs in two places. From the laptop app (localhost), solves live in a file (see store.mjs)
// and Windows looks up the cube's address. As a website there is no app behind it, so both stay in this browser.
const WEBSITE = location.hostname !== 'localhost';

/** Applies changes to the saved history and returns all of it. */
async function exchange(changes) {
  if (WEBSITE) return history.exchange(changes);
  const empty = !changes.upsert.length && !changes.remove.length;
  const res = await fetch('/api/solves', empty ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return res.json();
}

// Changes wait here until they are safely saved.
const PENDING = 'cube-timer-pending';
const OLD_STORE = 'cube-timer-solves'; // where earlier versions kept everything
// Everything saved, and the timed solves among it. The rest are practice runs.
let records = [], solves = [], deleted = null, lastTime = null, startedAt = 0, sending = false, retry = 0;

function stored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch (err) { console.error(`Could not read ${key}`, err); return fallback; }
}
const pending = stored(PENDING, { upsert: [], remove: [] });

function apply(list, { upsert, remove }) {
  const byDate = new Map(list.map((s) => [s.date, s]));
  for (const s of upsert) byDate.set(s.date, s);
  for (const d of remove) byDate.delete(d);
  return [...byDate.values()].sort((x, y) => x.date - y.date);
}
function setRecords(list) {
  records = list;
  solves = list.filter((r) => !r.practice);
}
function keepPending() {
  try { localStorage.setItem(PENDING, JSON.stringify(pending)); } catch (err) { console.error(err); }
}

function save({ upsert, remove }) {
  if (upsert) {
    pending.upsert = [...pending.upsert.filter((s) => s.date !== upsert.date), upsert];
    pending.remove = pending.remove.filter((d) => d !== upsert.date);
  }
  if (remove) {
    pending.upsert = pending.upsert.filter((s) => s.date !== remove);
    pending.remove = [...pending.remove, remove];
  }
  setRecords(apply(records, pending));
  keepPending();
  showHistory();
  sync();
  cloud.changed({ put: upsert ? [upsert.date] : [], del: remove ? [remove] : [] });
}

async function sync() {
  if (sending) return;
  sending = true;
  let again = false;
  try {
    const sent = { upsert: [...pending.upsert], remove: [...pending.remove] };
    const list = await exchange(sent);
    pending.upsert = pending.upsert.filter((s) => !sent.upsert.includes(s));
    pending.remove = pending.remove.filter((d) => !sent.remove.includes(d));
    again = pending.upsert.length + pending.remove.length > 0;
    keepPending();
    setRecords(apply(list, pending));
    $('saveError').hidden = true;
    showHistory();
    return true;
  } catch (err) {
    console.error('Could not save solves', err);
    $('saveError').hidden = false;
    clearTimeout(retry);
    retry = setTimeout(sync, 5000);
    return false;
  } finally {
    sending = false;
    if (again) sync();
  }
}

// --- Account ---

const cloud = new Cloud({
  ...CLOUD,
  local: () => records,
  async store({ upsert, remove }) {
    const good = upsert.map((r) => (r.practice ? cleanRun(r) : cleanSolve(r))).filter(Boolean);
    const list = await exchange({ upsert: good, remove });
    setRecords(apply(list, pending));
    showHistory();
  },
  cubes: { read: () => stored(MACS, {}), write: (all) => localStorage.setItem(MACS, JSON.stringify(all)) },
  onChange: showAccount,
});
const SAVED = WEBSITE ? 'Solves are kept in this browser, on this device.' : 'Solves are saved in a file on this laptop.';
function showAccount() {
  const { email, problem } = cloud;
  $('account').hidden = !cloud.on;
  $('account').textContent = email ? 'Sign out' : 'Sign in';
  $('storageNote').textContent = email
    ? (!problem ? `Saved to your account, ${email}.` : problem === 'offline' ? 'No connection. New solves will be saved to your account when you’re back online.' : `Not saved to your account: ${problem}.`)
    : problem ? `${SAVED} ${problem}.` : WEBSITE ? `${SAVED} Clearing its data erases them, so download a backup now and then.` : SAVED;
}
$('account').onclick = () => {
  if (cloud.email) { cloud.leave(); return; }
  $('signForm').reset();
  signStep(null);
  $('signDialog').showModal();
};
let signing = null; // the address the email went to
function signStep(email) {
  signing = email;
  $('signEmailRow').hidden = Boolean(email);
  $('signEmail').disabled = Boolean(email);
  $('signSent').hidden = !email;
  $('signCode').required = Boolean(email);
  $('signTo').textContent = email ?? '';
  $('signError').textContent = '';
  $('signGo').textContent = email ? 'Sign in' : 'Send email';
  if (email) $('signCode').focus();
}
$('signForm').onsubmit = async (e) => {
  e.preventDefault();
  $('signError').textContent = '';
  $('signGo').disabled = true;
  try {
    if (signing) {
      await cloud.enter(signing, $('signCode').value.replace(/\s/g, ''));
      $('signDialog').close();
    } else {
      const email = $('signEmail').value.trim();
      await cloud.ask(email, location.origin + location.pathname);
      signStep(email);
    }
  } catch (err) {
    console.error(err);
    $('signError').textContent = err instanceof TypeError ? 'No connection. Try again.' : err.message;
  }
  $('signGo').disabled = false;
};
$('signCancel').onclick = () => $('signDialog').close();
// Signing in with the link happens in a new tab. The others notice it here.
addEventListener('storage', (e) => {
  if (e.key !== 'cube-timer-cloud') return;
  if (cloud.email && $('signDialog').open) $('signDialog').close();
  showAccount();
});
for (const event of ['focus', 'online']) addEventListener(event, () => cloud.sync());
setInterval(() => { if (!document.hidden) cloud.sync(); }, 120000);
async function startAccount() {
  const { hash } = location;
  if (!Cloud.isArrival(hash)) { showAccount(); return cloud.sync(); }
  window.history.replaceState(null, '', location.pathname); // keep the keys out of the address
  try { await cloud.arrive(hash, (email) => confirm(`Sign in as ${email} on this device?`)); } catch (err) { console.error(err); cloud.report(err instanceof TypeError ? 'No connection, so signing in didn’t work' : err.message); }
}

// --- Backup file ---

$('download').onclick = () => {
  const backup = { app: 'cube-timer', version: 1, solves: records };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' }));
  const d = new Date();
  link.download = `cube-solves-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
};
$('restore').onclick = () => $('restoreFile').click();
$('restoreFile').onchange = async () => {
  const file = $('restoreFile').files[0];
  $('restoreFile').value = '';
  if (!file) return;
  const say = (text) => { $('backupNote').textContent = text; };
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data?.solves; // also accepts the laptop's solves.json
    if (!Array.isArray(list)) throw new Error('no solves in it');
    const good = new Map(list.map((r) => (r?.practice ? cleanRun(r) : cleanSolve(r))).filter(Boolean).map((s) => [s.date, s]));
    const here = new Set(records.map((s) => s.date));
    const fresh = [...good.values()].filter((s) => !here.has(s.date));
    if (fresh.length) saveMany(fresh);
    const runs = fresh.filter((r) => r.practice).length, added = fresh.length - runs;
    const parts = [`Added ${added} ${added === 1 ? 'solve' : 'solves'}${runs ? ` and ${runs} practice ${runs === 1 ? 'run' : 'runs'}` : ''}.`];
    if (good.size > fresh.length) parts.push(`${good.size - fresh.length} already here.`);
    if (list.length > good.size) parts.push(`${list.length - good.size} couldn’t be read.`);
    say(parts.join(' '));
  } catch (err) {
    console.error(err);
    say('That file isn’t a cube timer backup.');
  }
};
function saveMany(list) {
  const dates = new Set(list.map((s) => s.date));
  pending.upsert.push(...list);
  pending.remove = pending.remove.filter((d) => !dates.has(d));
  setRecords(apply(records, pending));
  keepPending();
  showHistory();
  sync();
  cloud.changed({ put: [...dates] });
}

async function loadHistory() {
  const old = stored(OLD_STORE, []);
  if (old.length) {
    const waiting = new Set([...pending.upsert.map((s) => s.date), ...pending.remove]);
    pending.upsert = [...old.filter((s) => !waiting.has(s.date)), ...pending.upsert];
    keepPending();
  }
  setRecords(apply(records, pending));
  showHistory();
  // Only drop the browser's old copy once the file has it.
  const ok = await sync();
  if (ok && old.length) localStorage.removeItem(OLD_STORE);
  return ok;
}

// Scrambles come from a background worker, which keeps one ready in advance.
let spare = null, scrambleError = false;
const scrambler = new Worker('scrambler.js');
scrambler.onmessage = ({ data }) => {
  if (session.scramble.length || (session.own && session.phase !== 'idle')) { spare = data; return; }
  session.newScramble(data);
  showSession();
  scrambler.postMessage('next');
};
scrambler.onerror = (e) => { console.error(e.message); scrambleError = true; showSession(); };
scrambler.postMessage('next');

function nextScramble() {
  const s = spare;
  spare = null;
  if (s) scrambler.postMessage('next');
  return s;
}

const session = new Session({
  waits: true,
  nextScramble,
  timesOf,
  onSolve(solve) {
    if (conn) solve.cube = conn.deviceName;
    lastTime = solve;
    deleted = null;
    save({ upsert: solve });
  },
});

const practice = practicePage.createPractice({
  timesOf,
  onRun(run) {
    if (conn) run.cube = conn.deviceName;
    save({ upsert: run });
  },
  onDelete: (run) => save({ remove: run.date }),
});

const sandbox = sandboxPage.createSandbox({ onDelete: (run) => save({ remove: run.date }) });

// Any OLL or PLL done outside a scramble or a timed solve is recorded too, once turning pauses.
let page = 'timer', heard = [], hearTimer = 0;
const listener = new Listener({
  timesOf,
  onRun(run) {
    if (conn) run.cube = conn.deviceName;
    heard.push(run);
  },
});
function hearOut() {
  clearTimeout(hearTimer);
  if (pages[page]?.midway()) { hearTimer = setTimeout(hearOut, 1500); return; }
  listener.finish();
  saveHeard();
}
function saveHeard() {
  if (!heard.length) return;
  const runs = heard;
  heard = [];
  practice.heard(runs.at(-1));
  for (const run of runs) save({ upsert: run });
  if (page !== 'sandbox') status(runs.map((r) => `${caseTitle(r.practice, r.name)} ${format(r.ms)}`).join(', '), 'ok');
}
/** One turn. `used` is how many of the latest turns were for something else, like a scramble or a run in Practice. */
function hear(event, used) {
  listener.turn(event);
  clearTimeout(hearTimer);
  if (used === Infinity) listener.clear();
  else if (used) { listener.taken(used); saveHeard(); }
  else hearTimer = setTimeout(hearOut, 1500);
}

// The Timer, Sandbox and Practice pages share the cube on screen and its Gyro switch, and only the open one follows
// your turns. Behind the other pages, the timer keeps going.
const pages = { practice, sandbox };
function switchPage() {
  const next = practicePage.active() ? 'practice' : sandboxPage.active() ? 'sandbox' : 'timer';
  if (page === next) return;
  hearOut();
  page = next;
  document.querySelector(`#${page}Live .over`).after(stage);
  document.querySelector(`#${page}View .switches`).prepend($('useGyro').parentElement);
  if (pages[page]) {
    if (session.phase === 'solving') session.abandon();
    pages[page].open(conn && stateKnown ? state : null);
  } else {
    if (conn && stateKnown) session.snapshot(state);
    showSession();
  }
}
addEventListener('hashchange', switchPage); // runs after library.js has switched pages

const TOUCH = matchMedia('(pointer: coarse)').matches;
const HOLD_WITH = TOUCH ? 'the timer' : 'Space';
const inspecting = () => session.phase === 'ready' && session.inspectFrom !== null;
let ticking = false;
function tick() {
  ticking = false;
  if (session.phase === 'solving') $('time').textContent = format(performance.now() - startedAt);
  else if (inspecting() || holdFrom !== null) {
    if (inspecting()) showInspection(performance.now() - session.inspectFrom);
    if (holdFrom !== null) showHold();
  } else return;
  startTicking();
}
function startTicking() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(tick);
}

function showInspection(ms) {
  const penalty = inspectionPenalty(ms);
  $('time').textContent = penalty || Math.ceil((15000 - ms) / 1000);
  $('time').dataset.phase = penalty ? 'late' : ms >= 8000 ? 'hurry' : 'ready';
  // Judges call out at 8 and 12 seconds.
  const hint = penalty === 'DNF' ? 'Over 17 seconds. This solve will be a DNF.'
    : penalty ? 'Over 15 seconds. Starting now adds 2 seconds.'
    : ms >= 12000 ? '12 seconds gone.' : ms >= 8000 ? '8 seconds gone.'
    : session.needsRelease ? `Look it over, then hold ${HOLD_WITH} until it turns green.` : 'Look it over. The timer starts on your first turn.';
  if ($('hint').textContent !== hint) $('hint').textContent = hint;
  $('hint').dataset.kind = penalty ? 'error' : 'ok';
}

const INSPECT = 'cube-timer-inspection';
$('useInspection').checked = localStorage.getItem(INSPECT) !== 'off';
$('useInspection').onchange = () => {
  localStorage.setItem(INSPECT, $('useInspection').checked ? 'on' : 'off');
  if (session.phase === 'ready') session.inspectFrom = null;
  showSession();
};
function inspect() {
  session.startInspection(performance.now());
  showSession();
}
$('inspect').onclick = inspect;
// --- Starting like a competition timer: hold until it turns green, then let go ---

const HOLD = 'cube-timer-hold', HOLD_MS = 550; // how long the official timers need
let holdFrom = null;
if (TOUCH) $('holdLabel').textContent = 'Hold timer';
session.needsRelease = $('useHold').checked = localStorage.getItem(HOLD) === 'on';
$('useHold').onchange = () => {
  localStorage.setItem(HOLD, $('useHold').checked ? 'on' : 'off');
  session.needsRelease = $('useHold').checked;
  holdFrom = null;
  showSession();
};
const OWN = 'cube-timer-own-scramble';
$('useOwn').checked = localStorage.getItem(OWN) === 'on';
if ($('useOwn').checked) session.setOwn(true);
$('useOwn').onchange = () => {
  localStorage.setItem(OWN, $('useOwn').checked ? 'on' : 'off');
  session.setOwn($('useOwn').checked);
  showSession();
};
const mixedUp = () => session.own && conn && session.phase === 'scramble' && session.state && session.state !== SOLVED;
function doneMixing() {
  if (session.doneMixing() && $('useInspection').checked) session.startInspection(performance.now());
  showSession();
}
$('doneMixing').onclick = doneMixing;
$('startScramble').onclick = () => { session.startScramble(); showSession(); };

const mustInspect = () => $('useInspection').checked && !inspecting();
const canHold = () => session.phase === 'ready' && session.needsRelease && !mustInspect();
function press() {
  if (mixedUp()) {
    doneMixing();
    if (inspecting()) return;
  }
  if (session.phase !== 'ready') return;
  if (mustInspect()) { inspect(); return; } // that press only starts inspection; the next one is the hold
  if (canHold()) { holdFrom = performance.now(); showSession(); startTicking(); }
}
function letGo() {
  if (holdFrom === null) return;
  const now = performance.now(), long = now - holdFrom >= HOLD_MS;
  holdFrom = null;
  if (long && canHold()) session.release(now);
  showSession();
}
function showHold() {
  const green = performance.now() - holdFrom >= HOLD_MS;
  $('time').dataset.phase = green ? 'armed' : 'hold';
  const hint = green ? 'Let go to start.' : 'Keep holding…';
  if ($('hint').textContent !== hint) $('hint').textContent = hint;
  $('hint').dataset.kind = green ? 'ok' : '';
}
// Once scrambled, Space does nothing else, so it can't press Disconnect by accident.
for (const type of ['keydown', 'keyup']) {
  addEventListener(type, (e) => {
    if (e.code !== 'Space' || $('timerView').hidden || session.phase === 'idle' || (session.phase === 'scramble' && holdFrom === null && !mixedUp())) return;
    e.preventDefault();
    if (type === 'keyup') letGo(); else if (!e.repeat) press();
  }, true);
}
addEventListener('blur', () => { if (holdFrom !== null) { holdFrom = null; showSession(); } });
// Without a keyboard, hold the big numbers instead.
$('time').onpointerdown = (e) => { if (e.button === 0 && canHold()) { $('time').setPointerCapture(e.pointerId); press(); } };
$('time').onpointerup = letGo;
$('time').onpointercancel = () => { holdFrom = null; showSession(); };
$('time').oncontextmenu = (e) => { if (session.needsRelease) e.preventDefault(); };
// A button clicked with the mouse shouldn't react to the next press of Space.
addEventListener('click', (e) => { if (e.detail && e.target.closest('button, .check')) document.activeElement?.blur(); });

let passing = false; // the status message is about something that is over once a scramble gets going

/** Keeps a given scramble on one line by shrinking it if needed. On phones that would be too small to read, so it wraps. */
let fitted = '';
function fitScramble() {
  const el = $('scramble'), one = !session.own && innerWidth > 700;
  const key = [one, el.clientWidth, el.textContent].join();
  if (key === fitted || !el.clientWidth) return;
  fitted = key;
  el.classList.toggle('oneline', one);
  el.style.fontSize = '';
  if (one && el.scrollWidth > el.clientWidth) {
    el.style.fontSize = `${Math.floor(parseFloat(getComputedStyle(el).fontSize) * (el.clientWidth / el.scrollWidth) * 10) / 10}px`;
  }
}
new ResizeObserver(fitScramble).observe($('scramble'));

function showSession() {
  const { phase, step, scramble } = session;
  if (passing && conn && phase !== 'idle' && (step > 0 || phase !== 'scramble')) { passing = false; status('Connected.', 'ok'); }
  if (phase !== 'ready') holdFrom = null;
  if (phase === 'solving') {
    if (!startedAt) { startedAt = performance.now(); startTicking(); }
  } else {
    startedAt = 0;
    $('time').textContent = phase === 'ready' ? '0.00' : format(lastTime ? result(lastTime) : 0);
  }
  $('time').dataset.phase = phase === 'ready' && session.needsRelease ? 'waiting' : phase;

  const { own } = session;
  const fix = own ? [] : session.fix;
  const lost = !own && conn && session.state && phase === 'scramble' && (step < 0 || fix.length > 8);
  const moves = !own ? scramble : !conn || phase === 'idle' ? [] : (phase === 'scramble' ? session.mixed : session.ownScramble) ?? [];
  $('scramble').replaceChildren(...moves.map((m, i) => {
    const el = document.createElement('span');
    el.textContent = flip(m);
    el.className = own ? (phase === 'scramble' ? '' : 'done') : phase === 'idle' ? '' : step > i ? 'done' : step === i && conn && !lost ? 'next' : '';
    return el;
  }));
  $('hint').dataset.kind = '';
  let hint;
  if (!scramble.length && !own) hint = scrambleError ? 'Couldn’t make a scramble. Refresh the page to try again.' : 'Making a scramble…';
  else if (!conn) hint = 'Connect your cube to start.';
  else if (!session.state) hint = 'Reading your cube…';
  else if (phase === 'idle') hint = ''; // the Start scramble button says it all
  else if (phase === 'solving') hint = 'Solving. The timer stops when the cube is solved.';
  else if (phase === 'ready') { hint = $('useInspection').checked ? (TOUCH ? 'Ready. Tap Start inspection.' : 'Press Space')
    : session.needsRelease ? `Ready. Hold ${HOLD_WITH} until it turns green, then let go.` : 'Ready. The timer starts on your first turn.'; $('hint').dataset.kind = 'ok'; }
  else if (own) hint = !mixedUp() ? '' : TOUCH ? 'Tap Done scrambling when you’re finished.'
    : 'Press Space when you’re done scrambling.';
  else if (lost) hint = 'Solve your cube first. If it already is, press Reset cube.';
  else if (fix.length) { hint = `Wrong turn. To get back, do ${fix.map(flip).join(' ')}`; $('hint').dataset.kind = 'error'; }
  else hint = step === 0 ? 'Yellow on top, orange in front. Follow the scramble.' : `${step} of ${scramble.length}`;
  $('hint').textContent = hint;
  $('timerView').classList.toggle('resting', own && !moves.length);
  fitScramble();
  $('inspect').hidden = !TOUCH || phase !== 'ready' || !$('useInspection').checked || inspecting();
  if (inspecting()) { showInspection(performance.now() - session.inspectFrom); startTicking(); }
  if (holdFrom !== null) showHold();
  $('doneMixing').hidden = !mixedUp();
  $('startScramble').hidden = phase !== 'idle' || !conn || !session.state || (!own && !scramble.length);
  $('useOwn').disabled = phase === 'solving';
  $('newScramble').disabled = own ? phase === 'idle' : !scramble.length;
  $('newScramble').textContent = phase === 'solving' ? 'Cancel solve' : own ? 'Cancel scramble' : 'New scramble';
}

const COLORS = { U: 'white', R: 'red', F: 'green', D: 'yellow', L: 'orange', B: 'blue' };

function showBreakdown() {
  const solve = solves.at(-1);
  $('breakdown').hidden = !solve?.steps;
  if (!solve?.steps) return;
  const { face, ms, moves } = solve.steps;
  $('crossColor').textContent = `Solve ${solves.length}, ${COLORS[face]} cross`;
  const cases = [solve.oll, solve.pll];
  $('bar').replaceChildren(...STEPS.flatMap((name, i) => {
    if (!ms[i]) return [];
    const el = document.createElement('div');
    el.className = `step${i}`;
    el.style.flexGrow = ms[i];
    el.title = `${name}: ${format(ms[i])}`;
    return [el];
  }));
  $('steps').replaceChildren(...STEPS.map((name, i) => {
    const row = document.createElement('tr');
    const cell = (tag, text) => { const el = document.createElement(tag); el.textContent = text; row.append(el); return el; };
    const key = document.createElement('i');
    key.className = `step${i}`;
    const which = i >= 2 ? cases[i - 2] : null;
    const head = cell('th', !which ? name : which === 'skip' ? `${name} skip` : caseTitle(name, which));
    head.scope = 'row';
    head.prepend(key);
    cell('td', format(ms[i]));
    cell('td', solve.ms ? `${Math.round((ms[i] / solve.ms) * 100)}%` : '–');
    cell('td', `${moves[i]}`);
    return row;
  }));
}

function showHistory() {
  showBreakdown();
  statsPage.update(solves);
  const runs = records.filter((r) => r.practice);
  practice.update(runs, solves);
  sandbox.update(runs);
  $('best').textContent = format(best(solves));
  $('ao5').textContent = format(average(solves, 5));
  $('ao12').textContent = format(average(solves, 12));
  $('total').textContent = solves.length;
  $('undoDelete').hidden = !deleted;
  $('download').disabled = !records.length;
  $('empty').hidden = solves.length > 0;
  $('older').hidden = solves.length <= 100;
  $('list').replaceChildren(...solves.map((s, i) => ({ s, i })).slice(-100).reverse().map(({ s, i }) => {
    const row = document.createElement('li');
    const add = (tag, cls, text) => { const el = document.createElement(tag); el.className = cls; el.textContent = text; row.append(el); return el; };
    add('span', 'n dim', i + 1);
    add('strong', 't', format(result(s)) + (s.penalty === '+2' ? '+' : ''));
    add('span', 'dim m', `${s.moves} moves${s.ms ? `, ${(s.moves / (s.ms / 1000)).toFixed(1)} per second` : ''}`);
    add('span', 'dim s', [s.own ? (s.scramble ? 'Own scramble:' : 'Own scramble') : '', ...s.scramble.split(' ').filter(Boolean).map(flip)].filter(Boolean).join(' '));
    if (s.steps) add('span', 'dim p', STEPS.map((name, k) => {
      const which = k === 2 ? s.oll : k === 3 ? s.pll : null;
      return `${name}${which && which !== 'skip' ? ` ${which}:` : ''} ${format(s.steps.ms[k])}`;
    }).join('   '));
    for (const p of ['+2', 'DNF']) {
      const b = add('button', 'small', p);
      b.setAttribute('aria-pressed', s.penalty === p);
      b.onclick = () => {
        const changed = { ...s, penalty: s.penalty === p ? '' : p };
        if (lastTime?.date === s.date) lastTime = changed;
        save({ upsert: changed });
        showSession();
      };
    }
    add('button', 'small', 'Delete').onclick = () => {
      deleted = s;
      if (lastTime?.date === s.date) lastTime = null;
      save({ remove: s.date });
      showSession();
    };
    return row;
  }));
}

$('undoDelete').onclick = () => {
  const solve = deleted;
  deleted = null;
  save({ upsert: solve });
};
$('newScramble').onclick = () => {
  if (session.phase === 'solving') {
    const again = session.own ? session.ownScramble?.map(flip).join(' ') : null;
    session.abandon();
    status(!session.own ? 'Canceled. To do the same scramble again, solve your cube and press Start scramble.'
      : again ? `Canceled. To do it again, solve your cube and scramble with ${again}` : 'Canceled.');
    passing = true;
  } else if (session.own) session.abandon();
  else session.newScramble();
  showSession();
};
// --- Cube events ---

function onEvent(e) {
  if (e.type === 'MOVE') {
    state = applyMove(state, e.move);
    view.turn(e.move, state);
    const held = heldBefore(lastMoveAt);
    lastMoveAt = performance.now();
    if (stateKnown) followTurn(flip(e.move), held);
    if (stateKnown && pages[page]) hear(e, pages[page].turn(state, e, held) ?? 0);
    else if (stateKnown) {
      const free = session.phase === 'idle';
      if (!free) hearOut();
      session.turn(state, e);
      hear(e, free && session.phase === 'idle' ? 0 : Infinity);
      showSession();
    }
    // Once turning pauses, ask the cube for its real state and compare.
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => conn?.sendCommand({ type: 'REQUEST_FACELETS' }).catch(() => {}), 700);
  } else if (e.type === 'FACELETS' && e.facelets.length === 54) {
    // Mid-turning, the snapshot can be a move behind what is on screen.
    if (stateKnown && performance.now() - lastMoveAt < 400) return;
    const match = state === e.facelets;
    stateKnown = true;
    state = e.facelets;
    if (!match) { view.show(state); hearOut(); listener.clear(); followClear(); } // a turn got lost
    if (pages[page]) pages[page].snapshot(state);
    else { session.snapshot(state); showSession(); }
  } else if (e.type === 'GYRO') {
    const q = fromCube(e.quaternion);
    session.hold(q, e.timestamp); // still recorded with the solve when the picture doesn't follow it
    if (!useGyro) return;
    const at = performance.now();
    readings = [...(gyro ? readings.filter((r) => at - r.at < 1500) : []), { at, q }];
    if (gyro) gyro.target = q;
    else {
      gyro = new Smoother(q);
      align = multiply(HOME, conjugate(q));
      requestAnimationFrame(animate);
    }
  } else if (e.type === 'BATTERY') {
    $('battery').textContent = `Battery ${e.batteryLevel}%`;
    $('battery').hidden = false;
  } else if (e.type === 'DISCONNECT') {
    ended('The cube disconnected. Turn a face to wake it, then connect again.');
  }
}

function ended(text) {
  clearTimeout(idleTimer);
  sub?.unsubscribe();
  sub = conn = null;
  $('battery').hidden = true;
  const midSolve = session.phase === 'solving';
  session.abandon({ stateLost: true });
  hearOut();
  listener.clear();
  followClear();
  practice.connected(false);
  sandbox.connected(false);
  showSession();
  if (midSolve) text += ' That solve wasn’t saved.';
  if (gyro) { align = multiply(align, gyro.shown); gyro = null; } // hold the last pose
  $('connect').textContent = 'Connect cube';
  status(text);
}

// "GANi4_A26E" ends with the last two bytes of the cube's address.
const suffix = (name) => /_([0-9a-f]{4})$/i.exec(name || '')?.[1].toUpperCase();
const matches = (mac, name) => !suffix(name) || mac.replaceAll(':', '').endsWith(suffix(name));

async function refreshCubes(name) {
  try {
    const r = await (await fetch('/api/cubes' + (name ? '?name=' + encodeURIComponent(name) : ''))).json();
    cubes = r.cubes;
    return r;
  } catch { return { cubes, scanning: false }; }
}

// Addresses that worked before, by cube name, so each device only asks once.
const MACS = 'cube-timer-addresses'; // also kept with the account, see cloud.js
let triedSaved = null;
function rememberMac(name, mac) {
  const all = stored(MACS, {});
  const news = mac && all[name] !== mac;
  if (mac) all[name] = mac; else delete all[name];
  try { localStorage.setItem(MACS, JSON.stringify(all)); } catch (err) { console.error(err); }
  if (news) cloud.cubesChanged();
}

async function findMac(device, isFallback) {
  // The library asks again after its own lookup fails; only then involve the user.
  let known = cubes.find((c) => c.name === device.name);
  if (known) return known.mac;
  const saved = stored(MACS, {})[device.name];
  if (saved) { triedSaved = device.name; return saved; }
  if (!isFallback) return null;
  if (WEBSITE) return askMac(device.name);
  status('Looking up the cube’s address through Windows. This can take 30 seconds…', 'busy');
  const until = Date.now() + 35000;
  while (Date.now() < until) {
    const r = await refreshCubes(device.name);
    known = cubes.find((c) => c.name === device.name);
    if (known) return known.mac;
    if (r.scanError || !r.scanning) break;
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return askMac(device.name);
}

function askMac(name) {
  return new Promise((resolve) => {
    $('macName').textContent = name || 'your cube';
    $('macError').textContent = '';
    $('macForm').onsubmit = (ev) => {
      ev.preventDefault();
      const hex = $('mac').value.replace(/[^0-9a-f]/gi, '').toUpperCase();
      if (hex.length !== 12) { $('macError').textContent = 'An address has 12 characters, like 0C:3D:5E:12:34:56.'; return; }
      const mac = hex.match(/../g).join(':');
      if (!matches(mac, name)) { $('macError').textContent = `This cube’s address should end in ${suffix(name).match(/../g).join(':')}.`; return; }
      $('macDialog').close(mac);
    };
    $('macDialog').returnValue = '';
    $('macDialog').onclose = () => resolve($('macDialog').returnValue || null);
    $('macDialog').showModal();
  });
}
$('macCancel').onclick = () => $('macDialog').close('');

$('connect').onclick = async () => {
  if (connecting) return;
  if (conn) {
    const c = conn;
    ended('Disconnected.');
    await c.disconnect().catch(() => {});
    return;
  }
  connecting = true;
  triedSaved = null;
  $('connect').disabled = true;
  try {
    status('Pick your cube in the browser’s list. Turn a face if it isn’t there.', 'busy');
    conn = await connectSmartCube({ macAddressProvider: findMac, onStatus: (s) => status(s, 'busy') });
    gyro = null; align = HOME; pose(); stateKnown = false; state = SOLVED; lastMoveAt = 0;
    sub = conn.events$.subscribe(onEvent);
    if (conn.deviceMAC) rememberMac(conn.deviceName, conn.deviceMAC);
    $('connect').textContent = 'Disconnect';
    status('Connected.', 'ok');
    practice.connected(true);
    sandbox.connected(true);
    showSession();
    for (const type of ['REQUEST_FACELETS', 'REQUEST_BATTERY']) {
      await conn?.sendCommand({ type }).catch((err) => console.warn(type, err));
    }
  } catch (err) {
    console.error(err);
    conn = null;
    if (triedSaved) rememberMac(triedSaved, null); // it didn't work, so ask next time
    status(err.name === 'NotFoundError' ? 'No cube picked. Turn a face to wake it, then try again.' : `Couldn’t connect: ${err.message}`, 'error');
  } finally {
    connecting = false;
    $('connect').disabled = false;
  }
};

const GYRO = 'cube-timer-gyro';
let useGyro = localStorage.getItem(GYRO) !== 'off';
$('useGyro').checked = useGyro;
$('useGyro').onchange = () => {
  useGyro = $('useGyro').checked;
  localStorage.setItem(GYRO, useGyro ? 'on' : 'off');
  if (useGyro) return; // the next reading starts it, from the normal view
  gyro = null;
  align = HOME;
  pose();
};

function recenter() {
  align = gyro ? multiply(HOME, conjugate(gyro.shown)) : HOME;
  pose();
}
$('recenter').onclick = recenter;

// Tells the app and the cube that the cube in your hands is solved and in the normal position.
$('resetCube').onclick = async () => {
  recenter();
  state = SOLVED;
  view.show(state);
  if (!conn) return;
  // Start over first, so this can't count as finishing a solve or a practice run.
  session.state = SOLVED;
  session.abandon();
  listener.clear();
  followClear();
  if (page === 'practice') practice.reset(state);
  if (page === 'sandbox') sandbox.snapshot(state);
  showSession();
  try {
    await conn.sendCommand({ type: 'REQUEST_RESET' });
    status('Reset. The app now takes your cube as solved.', 'ok');
    passing = true;
    await conn?.sendCommand({ type: 'REQUEST_FACELETS' });
  } catch (err) { status(`Couldn’t reset the cube: ${err.message}`, 'error'); }
};

$('saveError').textContent = WEBSITE
  ? 'This browser won’t save your solves. It may be full, or in private mode. Download a backup so you don’t lose them.'
  : 'Can’t reach the timer app, so new solves are only kept in this browser for now. Start the app again and they’ll be saved.';
if (WEBSITE) navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear them on its own

showSession();
switchPage();
showAccount();
(async () => {
  // Syncing compares with what is here, so that has to be loaded first.
  while (!await loadHistory()) await new Promise((go) => setTimeout(go, 3000));
  cloud.ready = true;
  startAccount();
})();

if (!navigator.bluetooth) {
  $('connect').disabled = true;
  status('This browser can’t connect to your cube. Use Chrome or Edge on a computer or an Android phone.', 'error');
} else {
  status('Turn a face to wake your cube, then connect.');
  // On the laptop, look ahead of time: the cube is easiest for Windows to find before it is connected.
  if (!WEBSITE) (async function poll() {
    if (!conn && !connecting) await refreshCubes();
    if (!cubes.length) setTimeout(poll, 3000);
  })();
}
