// The Algorithms page.
import { LIBRARY, pieceAt } from './cases.js';
import { ALTERNATIVES } from './alternatives.js';
import { pick } from './choices.js';
import { Follower } from './follow.js';

const $ = (id) => document.getElementById(id);
const COLOR = { U: '#f6d21f', D: '#f7f7f4', F: '#f57c14', B: '#d42a2a', R: '#1f5fd0', L: '#18a34a' }; // yellow on top, orange in front
const PLAIN = '#7d8681';
const NS = 'http://www.w3.org/2000/svg';

function shape(tag, attributes) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  return el;
}

/** Last layer seen from above, with the side stickers around it. */
function topView({ set, state }) {
  const svg = shape('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  svg.append(shape('rect', { x: 13, y: 13, width: 74, height: 74, rx: 4, fill: '#111' }));
  const color = (i) => (set === 'OLL' && state[i] !== 'U' ? PLAIN : COLOR[state[i]]);
  const box = (i, x, y, width, height) => svg.append(shape('rect', { x, y, width, height, rx: 2.5, fill: color(i) }));
  for (let i = 0; i < 9; i++) box(i, 15 + (i % 3) * 24, 15 + Math.floor(i / 3) * 24, 22, 22);
  for (let k = 0; k < 3; k++) {
    const at = 15 + k * 24;
    // Side stickers left to right, or back to front.
    for (const [i, x, y, w, h] of [[18 + k, at, 89, 22, 7], [47 - k, at, 4, 22, 7], [36 + k, 4, at, 7, 22], [11 - k, 89, at, 7, 22]]) {
      if (set === 'PLL' || state[i] === 'U') box(i, x, y, w, h);
    }
  }
  return svg;
}

/** Top, front and right faces; last-layer pieces are grey because they don't matter yet. */
function cornerView({ state }) {
  const svg = shape('svg', { viewBox: '8 10 104 107', 'aria-hidden': 'true' });
  const point = { U: (r, c) => [15 + c * 15 + (3 - r) * 15, 37.5 + c * 7.5 - (3 - r) * 7.5], F: (r, c) => [15 + c * 15, 37.5 + c * 7.5 + r * 17], R: (r, c) => [60 + c * 15, 60 - c * 7.5 + r * 17] };
  for (const [face, start] of [['U', 0], ['F', 18], ['R', 9]]) {
    for (let k = 0; k < 9; k++) {
      const i = start + k, r = Math.floor(k / 3), c = k % 3;
      const names = pieceAt[i].map((j) => state[j]);
      const lastLayer = names.length > 1 && names.includes('U');
      const corners = [[r, c], [r, c + 1], [r + 1, c + 1], [r + 1, c]].map(([a, b]) => point[face](a, b).join(','));
      svg.append(shape('polygon', { points: corners.join(' '), fill: lastLayer ? PLAIN : COLOR[state[i]], stroke: '#111', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    }
  }
  return svg;
}

const TITLES = { OLL: (n) => `OLL ${n}`, PLL: (n) => `${n} perm`, F2L: (n) => `F2L ${n}` };
let current = 'OLL';

/** Writes out moves, with the first `done` of them green. */
function write(el, alg, done) {
  const key = `${done} ${alg}`;
  if (el.written === key) return;
  el.written = key;
  el.replaceChildren(...alg.split(' ').flatMap((m, i) => [Object.assign(document.createElement('span'), { textContent: m, className: i < done ? 'got' : '' }), ' ']));
}
/**
 * Fills `dd` with the algorithm, as a button that opens and closes a list of other ones for the same case. Pressing one
 * of those makes it yours. `dd.paint(follower)` turns the moves you have done green. With the list closed, the button shows whichever one you are doing.
 */
export function algorithm(set, c, dd = document.createElement('dd')) {
  const button = document.createElement('button'), more = document.createElement('div');
  dd.className = 'algorithm';
  button.setAttribute('aria-expanded', 'false');
  more.hidden = true;
  const list = document.createElement('ul'), others = ALTERNATIVES[set][c.name];
  const items = others.map((alg) => {
    const li = document.createElement('li'), use = document.createElement('button');
    use.onclick = () => pick(set, c.name, alg);
    li.append(use);
    list.append(li);
    return [use, alg];
  });
  more.append(list);
  let doing = null;
  dd.paint = (follower) => {
    doing = follower;
    const alg = follower?.alg ?? c.alg, done = follower?.done ?? 0;
    if (more.hidden) write(button, alg, done);
    else for (const [el, own] of [[button, c.alg], ...items]) write(el, own, follower?.doneOf(own) ?? 0);
  };
  dd.paint(null);
  button.onclick = () => { more.hidden = !more.hidden; button.setAttribute('aria-expanded', !more.hidden); dd.paint(doing); };
  dd.replaceChildren(button, more);
  return dd;
}

// Follows your turns through every case on the page.
const followers = new Map();
let cards = [], making = 0;
const active = () => !$('algView').hidden;
/** Getting a case ready takes a few milliseconds, so they come one at a time. */
function prepare() {
  clearTimeout(making);
  const card = active() && cards.find(({ key }) => !followers.has(key));
  if (!card) return;
  const { set, c, key } = card;
  followers.set(key, new Follower([c.alg, ...ALTERNATIVES[set][c.name]], c.setup));
  making = setTimeout(prepare);
}
function paint() {
  for (const { key, dd, setup, c } of cards) {
    const follower = followers.get(key);
    dd.paint(follower);
    write(setup, c.setup, follower?.setupDone ?? 0);
  }
}
/** One quarter turn, see `Follower.turn`. */
export function followTurn(move, held) {
  if (!active()) return;
  for (const { key } of cards) followers.get(key)?.turn(move, held);
  paint();
}
export function followClear() {
  for (const follower of followers.values()) follower.clear();
  paint();
}

document.addEventListener('algorithms', ({ detail: changed }) => {
  for (const { key, set, c, dd } of cards) if (changed.has(key)) algorithm(set, c, dd);
  for (const key of changed) followers.delete(key);
  paint();
  prepare();
});

function show() {
  for (const b of document.querySelectorAll('[data-set]')) b.setAttribute('aria-pressed', b.dataset.set === current);
  const wanted = $('algSearch').value.trim().toLowerCase();
  const list = LIBRARY[current].filter((c) => !wanted || TITLES[current](c.name).toLowerCase().split(' ').some((w) => w === wanted)
    || (current === 'PLL' && c.name.toLowerCase().startsWith(wanted)) || TITLES[current](c.name).toLowerCase() === wanted);
  $('algCount').textContent = list.length ? '' : 'No match';
  cards = [];
  $('algList').replaceChildren(...list.map((c) => {
    const card = document.createElement('li');
    card.className = 'card';
    const text = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = TITLES[current](c.name);
    const facts = document.createElement('dl');
    const term = (name) => Object.assign(document.createElement('dt'), { textContent: name });
    const dd = algorithm(current, c), setup = Object.assign(document.createElement('dd'), { className: 'setup' });
    cards.push({ key: `${current} ${c.name}`, set: current, c, dd, setup });
    facts.append(term('Algorithm'), dd, term('Setup'), setup);
    text.append(title, facts);
    if (current !== 'F2L') {
      const set = current, practice = document.createElement('button');
      practice.className = 'small';
      practice.textContent = 'Practice';
      practice.setAttribute('aria-label', `Practice ${TITLES[set](c.name)}`);
      practice.onclick = () => document.dispatchEvent(new CustomEvent('practice', { detail: { set, name: c.name } }));
      text.append(practice);
    }
    card.append(current === 'F2L' ? cornerView(c) : topView(c), text);
    return card;
  }));
  followClear();
  prepare();
}

for (const b of document.querySelectorAll('[data-set]')) b.onclick = () => { current = b.dataset.set; $('algSearch').value = ''; show(); };
$('algSearch').oninput = show;

/** The picture of one case, for use on other pages. */
export function picture(set, name) {
  const c = LIBRARY[set].find((x) => x.name === name);
  return c ? topView(c) : '';
}
export const caseTitle = (set, name) => TITLES[set](name);
export function openCase(set, name) {
  current = set;
  $('algSearch').value = name;
  show();
  location.hash = '#algorithms';
}

// --- Switching pages ---

const PAGES = { '#timer': ['timerView', 'toTimer'], '#sandbox': ['sandboxView', 'toSandbox'], '#algorithms': ['algView', 'toAlgs'], '#stats': ['statsView', 'toStats'], '#practice': ['practiceView', 'toPractice'] };
function route() {
  const page = PAGES[location.hash] ? location.hash : '#timer';
  for (const [hash, [view, link]] of Object.entries(PAGES)) {
    $(view).hidden = hash !== page;
    if (hash === page) $(link).setAttribute('aria-current', 'page'); else $(link).removeAttribute('aria-current');
  }
  if (page === '#algorithms' && !$('algList').children.length) show();
  else { followClear(); prepare(); }
}
addEventListener('hashchange', route);
route();
