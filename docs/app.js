import { connectSmartCube, cubeTimestampLinearFit } from './smartcube.js';
import { SOLVED, applyMove, fromCube, conjugate, multiply, toCss, Smoother } from './cube.js';
import { STEPS } from './breakdown.js';
import { Session, average, best, cleanSolve, format, inspectionPenalty, result } from './solve.js';

const $ = (id) => document.getElementById(id);
// Resting view: tilted so the top, front and right faces are visible.
const HOME = multiply({ x: Math.sin(0.22), y: 0, z: 0, w: Math.cos(0.22) }, { x: 0, y: Math.sin(-0.3), z: 0, w: Math.cos(-0.3) });

let conn = null, sub = null, state = SOLVED;
// align turns the gyro's own frame into the on-screen one. Dragging corrects it.
let align = HOME, gyro = null;
let connecting = false, stateKnown = false, lastMoveAt = 0, idleTimer = 0, cubes = [];

for (const f of 'URFDLB') {
  const face = document.createElement('div');
  face.className = 'face ' + f;
  for (let i = 0; i < 9; i++) face.append(document.createElement('i'));
  $('cube').append(face);
}
const stickers = [...document.querySelectorAll('.face i')];
const draw = () => stickers.forEach((el, i) => { el.dataset.c = state[i]; });
draw();
const pose = () => { $('cube').style.transform = toCss(gyro ? multiply(align, gyro.shown) : align); };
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
const SITE_STORE = 'cube-timer-site-solves';

/** Applies changes to the saved history and returns all of it. */
async function exchange(changes) {
  if (WEBSITE) {
    const list = apply(stored(SITE_STORE, []), changes);
    if (changes.upsert.length || changes.remove.length) localStorage.setItem(SITE_STORE, JSON.stringify(list));
    return list;
  }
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
let solves = [], deleted = null, lastTime = null, startedAt = 0, sending = false, retry = 0;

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
  solves = apply(solves, pending);
  keepPending();
  showHistory();
  sync();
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
    solves = apply(list, pending);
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

// --- Backup file ---

$('download').onclick = () => {
  const backup = { app: 'cube-timer', version: 1, solves };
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
    const good = new Map(list.map(cleanSolve).filter(Boolean).map((s) => [s.date, s]));
    const here = new Set(solves.map((s) => s.date));
    const fresh = [...good.values()].filter((s) => !here.has(s.date));
    if (fresh.length) saveMany(fresh);
    const parts = [`Added ${fresh.length} ${fresh.length === 1 ? 'solve' : 'solves'}.`];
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
  solves = apply(solves, pending);
  keepPending();
  showHistory();
  sync();
}

async function loadHistory() {
  const old = stored(OLD_STORE, []);
  if (old.length) {
    const waiting = new Set([...pending.upsert.map((s) => s.date), ...pending.remove]);
    pending.upsert = [...old.filter((s) => !waiting.has(s.date)), ...pending.upsert];
    keepPending();
  }
  solves = apply(solves, pending);
  showHistory();
  // Only drop the browser's old copy once the file has it.
  if (await sync() && old.length) localStorage.removeItem(OLD_STORE);
}

// Scrambles come from a background worker, which keeps one ready in advance.
let spare = null, scrambleError = false;
const scrambler = new Worker('scrambler.js');
scrambler.onmessage = ({ data }) => {
  if (session.scramble.length) { spare = data; return; }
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
  nextScramble,
  timesOf,
  onSolve(solve) {
    lastTime = solve;
    deleted = null;
    save({ upsert: solve });
  },
});

const TOUCH = matchMedia('(pointer: coarse)').matches;
const inspecting = () => session.phase === 'ready' && session.inspectFrom !== null;
let ticking = false;
function tick() {
  ticking = false;
  if (session.phase === 'solving') $('time').textContent = format(performance.now() - startedAt);
  else if (inspecting()) showInspection(performance.now() - session.inspectFrom);
  else return;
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
    : 'Look it over. The timer starts on your first turn.';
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
// Space starts inspection. Once scrambled it does nothing else, so it can't press Disconnect by accident.
for (const type of ['keydown', 'keyup']) {
  addEventListener(type, (e) => {
    if (e.code !== 'Space' || session.phase === 'scramble') return;
    e.preventDefault();
    if (type === 'keydown' && !e.repeat && $('useInspection').checked) inspect();
  }, true);
}

function showSession() {
  const { phase, step, scramble } = session;
  if (phase === 'solving') {
    if (!startedAt) { startedAt = performance.now(); startTicking(); }
  } else {
    startedAt = 0;
    $('time').textContent = phase === 'ready' ? '0.00' : format(lastTime ? result(lastTime) : 0);
  }
  $('time').dataset.phase = phase;

  const fix = session.fix;
  const lost = conn && session.state && phase === 'scramble' && (step < 0 || fix.length > 8);
  $('scramble').replaceChildren(...scramble.map((m, i) => {
    const el = document.createElement('span');
    el.textContent = m;
    el.className = step > i ? 'done' : step === i && conn && !lost ? 'next' : '';
    return el;
  }));
  $('hint').dataset.kind = '';
  let hint;
  if (!scramble.length) hint = scrambleError ? 'Couldn’t make a scramble. Refresh the page to try again.' : 'Making a scramble…';
  else if (!conn) hint = 'Connect your cube to start.';
  else if (!session.state) hint = 'Reading your cube…';
  else if (phase === 'solving') hint = 'Solving. The timer stops when the cube is solved.';
  else if (phase === 'ready') { hint = $('useInspection').checked ? (TOUCH ? 'Ready. Tap Start inspection.' : 'Ready. Press Space to start inspecting.') : 'Ready. The timer starts on your first turn.'; $('hint').dataset.kind = 'ok'; }
  else if (lost) hint = 'Solve your cube first, then follow the scramble.';
  else if (fix.length) { hint = `Wrong turn. To get back, do ${fix.join(' ')}`; $('hint').dataset.kind = 'error'; }
  else hint = step === 0 ? 'White on top, green in front. Follow the scramble.' : `${step} of ${scramble.length}`;
  $('hint').textContent = hint;
  $('markSolved').hidden = !lost;
  $('inspect').hidden = phase !== 'ready' || !$('useInspection').checked || inspecting();
  if (inspecting()) { showInspection(performance.now() - session.inspectFrom); startTicking(); }
  $('newScramble').disabled = !scramble.length;
  $('newScramble').textContent = phase === 'solving' ? 'Cancel solve' : 'New scramble';
}

const COLORS = { U: 'white', R: 'red', F: 'green', D: 'yellow', L: 'orange', B: 'blue' };

function showBreakdown() {
  const solve = solves.at(-1);
  $('breakdown').hidden = !solve?.steps;
  if (!solve?.steps) return;
  const { face, ms, moves } = solve.steps;
  $('crossColor').textContent = `Solve ${solves.length}, ${COLORS[face]} cross`;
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
    const head = cell('th', name);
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
  $('best').textContent = format(best(solves));
  $('ao5').textContent = format(average(solves, 5));
  $('ao12').textContent = format(average(solves, 12));
  $('total').textContent = solves.length;
  $('undoDelete').hidden = !deleted;
  $('download').disabled = !solves.length;
  $('empty').hidden = solves.length > 0;
  $('older').hidden = solves.length <= 100;
  $('list').replaceChildren(...solves.map((s, i) => ({ s, i })).slice(-100).reverse().map(({ s, i }) => {
    const row = document.createElement('li');
    const add = (tag, cls, text) => { const el = document.createElement(tag); el.className = cls; el.textContent = text; row.append(el); return el; };
    add('span', 'n dim', i + 1);
    add('strong', 't', format(result(s)) + (s.penalty === '+2' ? '+' : ''));
    add('span', 'dim m', `${s.moves} moves${s.ms ? `, ${(s.moves / (s.ms / 1000)).toFixed(1)} per second` : ''}`);
    add('span', 'dim s', s.scramble);
    if (s.steps) add('span', 'dim p', STEPS.map((name, k) => `${name} ${format(s.steps.ms[k])}`).join('   '));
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
$('newScramble').onclick = () => { session.abandon(); showSession(); };
$('markSolved').onclick = async () => {
  try {
    await conn.sendCommand({ type: 'REQUEST_RESET' });
    state = SOLVED;
    draw();
    session.snapshot(SOLVED);
    showSession();
    await conn.sendCommand({ type: 'REQUEST_FACELETS' });
  } catch (err) { status(`Couldn’t reset the cube: ${err.message}`, 'error'); }
};

// --- Cube events ---

function onEvent(e) {
  if (e.type === 'MOVE') {
    state = applyMove(state, e.move);
    draw();
    lastMoveAt = performance.now();
    if (stateKnown) {
      session.turn(state, e);
      showSession();
    }
    // Once turning pauses, ask the cube for its real state and compare.
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => conn?.sendCommand({ type: 'REQUEST_FACELETS' }).catch(() => {}), 700);
  } else if (e.type === 'FACELETS' && e.facelets.length === 54) {
    // Mid-turning, the snapshot can be a move behind what is on screen.
    if (stateKnown && performance.now() - lastMoveAt < 400) return;
    const match = state === e.facelets;
    $('sync').textContent = !stateKnown || match ? 'Matches cube' : 'Missed a move, corrected';
    stateKnown = true;
    state = e.facelets;
    draw();
    session.snapshot(state);
    showSession();
  } else if (e.type === 'GYRO') {
    const q = fromCube(e.quaternion);
    if (gyro) gyro.target = q;
    else {
      gyro = new Smoother(q);
      align = multiply(HOME, conjugate(q));
      requestAnimationFrame(animate);
    }
    $('gyro').textContent = 'Working';
  } else if (e.type === 'BATTERY') {
    $('battery').textContent = e.batteryLevel + '%';
  } else if (e.type === 'HARDWARE') {
    $('model').textContent = [e.hardwareName, e.softwareVersion && 'firmware ' + e.softwareVersion].filter(Boolean).join(', ');
  } else if (e.type === 'DISCONNECT') {
    ended('The cube disconnected. Turn a face to wake it, then connect again.');
  }
}

function ended(text) {
  clearTimeout(idleTimer);
  sub?.unsubscribe();
  sub = conn = null;
  const midSolve = session.phase === 'solving';
  session.abandon({ stateLost: true });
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
const MACS = 'cube-timer-addresses';
let triedSaved = null;
function rememberMac(name, mac) {
  const all = stored(MACS, {});
  if (mac) all[name] = mac; else delete all[name];
  try { localStorage.setItem(MACS, JSON.stringify(all)); } catch (err) { console.error(err); }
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
    for (const id of ['sync', 'gyro', 'battery', 'model']) $(id).textContent = '–';
    sub = conn.events$.subscribe(onEvent);
    if (conn.deviceMAC) rememberMac(conn.deviceName, conn.deviceMAC);
    $('address').textContent = conn.deviceMAC || '–';
    $('name').textContent = `${conn.deviceName} (${conn.protocol.name})`;
    $('connect').textContent = 'Disconnect';
    status('Connected.', 'ok');
    showSession();
    for (const type of ['REQUEST_FACELETS', 'REQUEST_HARDWARE', 'REQUEST_BATTERY']) {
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

$('recenter').onclick = () => {
  align = gyro ? multiply(HOME, conjugate(gyro.shown)) : HOME;
  pose();
};

$('saveError').textContent = WEBSITE
  ? 'This browser won’t save your solves. It may be full, or in private mode. Download a backup so you don’t lose them.'
  : 'Can’t reach the timer app, so new solves are only kept in this browser for now. Start the app again and they’ll be saved.';
$('storageNote').textContent = WEBSITE
  ? 'Solves are kept in this browser, on this device. Clearing its data erases them, so download a backup now and then.'
  : 'Solves are saved in a file on this laptop.';
if (WEBSITE) navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear them on its own

showSession();
loadHistory();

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
