// The Stats page.
import { STEPS } from './breakdown.js';
import { caseTitle, openCase, picture } from './library.js';
import { format } from './solve.js';
import { cases, progress, splits, summary } from './stats.js';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
let solves = [], range = 0, points = [], chart = null;
const showAll = { oll: false, pll: false };

function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
}
function draw(parent, tag, attributes, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}

export function update(list) {
  solves = list;
  render();
}

function render() {
  if ($('statsView').hidden) return;
  for (const b of document.querySelectorAll('[data-range]')) b.setAttribute('aria-pressed', Number(b.dataset.range) === range);
  // Averages may reach back before the chosen range, so work them out first and cut afterwards.
  const chosen = range ? solves.slice(-range) : solves;
  points = progress(solves).slice(-chosen.length || solves.length);
  $('statsEmpty').hidden = solves.length > 0;
  $('statsBody').hidden = solves.length === 0;
  if (!solves.length) return;

  const s = summary(chosen, points);
  $('tiles').replaceChildren(...[
    ['Solves', s.count], ['Mean', format(s.mean)], ['Best', format(s.best)], ['Best average of 5', format(s.ao5)],
    ['Best average of 12', format(s.ao12)], ['Turns per second', s.speed === null ? '–' : s.speed.toFixed(1)],
  ].map(([name, value]) => make('div', {}, make('dt', { textContent: name }), make('dd', { textContent: value }))));
  drawChart();
  showSplits(chosen);
  showCases('oll', chosen);
  showCases('pll', chosen);
}

// --- Progress chart ---

const STEPS_S = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
function drawChart() {
  const svg = $('chart');
  svg.replaceChildren();
  chart = null;
  $('tip').hidden = true;
  const dnfs = points.filter((p) => p.time === Infinity).length;
  $('chartNote').textContent = dnfs ? `${dnfs} DNF ${dnfs === 1 ? 'solve is' : 'solves are'} not drawn.` : '';
  const values = points.flatMap((p) => [p.time, p.ao5]).filter((v) => v !== null && Number.isFinite(v)).map((v) => v / 1000);
  if (!values.length) { $('chartNote').textContent = 'Every solve in this range is a DNF.'; return; }

  const width = svg.clientWidth, height = svg.clientHeight, left = 48, right = 14, top = 10, bottom = 28;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const span = Math.max(Math.max(...values) - Math.min(...values), 1);
  const step = STEPS_S.find((v) => span / v <= 5) ?? 7200;
  const low = Math.max(0, Math.floor(Math.min(...values) / step) * step);
  let high = Math.ceil(Math.max(...values) / step) * step;
  if (high === low) high += step;
  const x = (i) => (points.length === 1 ? (left + width - right) / 2 : left + 6 + (i / (points.length - 1)) * (width - left - right - 12));
  const y = (ms) => top + (1 - (ms / 1000 - low) / (high - low)) * (height - top - bottom);

  for (let i = 0; i <= Math.round((high - low) / step); i++) {
    const v = low + i * step, at = y(v * 1000);
    draw(svg, 'line', { x1: left, x2: width - right, y1: at, y2: at, class: 'grid' });
    draw(svg, 'text', { x: left - 8, y: at + 4, 'text-anchor': 'end' }, v >= 60 ? `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}` : step < 1 ? v.toFixed(1) : v);
  }
  const labels = new Set([0, points.length - 1]);
  if (points.length > 20 && width > 480) labels.add(Math.floor(points.length / 2));
  for (const i of labels) draw(svg, 'text', { x: x(i), y: height - 8, 'text-anchor': points.length === 1 ? 'middle' : i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle' }, `Solve ${points[i].number}`);

  const r = points.length <= 60 ? 4 : points.length <= 200 ? 3 : 2;
  points.forEach((p, i) => { if (Number.isFinite(p.time)) draw(svg, 'circle', { cx: x(i), cy: y(p.time), r, class: 'single' }); });
  let path = '', joined = false;
  points.forEach((p, i) => {
    const ok = p.ao5 !== null && Number.isFinite(p.ao5);
    if (ok) path += `${joined ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.ao5).toFixed(1)}`;
    joined = ok;
  });
  draw(svg, 'path', { d: path, class: 'average' });
  const cursor = draw(svg, 'line', { y1: top, y2: height - bottom, class: 'cursor', visibility: 'hidden' });
  chart = { x, width, cursor, at: points.length - 1 };
}

function point(i) {
  if (!chart) return;
  const p = points[i];
  chart.at = i;
  const at = chart.x(i);
  for (const k of ['x1', 'x2']) chart.cursor.setAttribute(k, at);
  chart.cursor.setAttribute('visibility', 'visible');
  const tip = $('tip');
  tip.replaceChildren(make('strong', { textContent: format(p.time) }), ` solve ${p.number}`,
    make('div', { textContent: p.ao5 === null ? 'No average of 5 yet' : `${format(p.ao5)} average of 5` }),
    make('div', { className: 'dim', textContent: new Date(p.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }));
  tip.hidden = false;
  tip.style.left = `${Math.min(Math.max(at - tip.offsetWidth / 2, 0), chart.width - tip.offsetWidth)}px`;
}
function leave() {
  $('tip').hidden = true;
  chart?.cursor.setAttribute('visibility', 'hidden');
}
$('chart').onpointermove = $('chart').onpointerdown = (e) => {
  if (!chart) return;
  const at = e.clientX - $('chart').getBoundingClientRect().left;
  const first = chart.x(0), last = chart.x(points.length - 1);
  const i = last === first ? 0 : Math.round(((at - first) / (last - first)) * (points.length - 1));
  point(Math.min(Math.max(i, 0), points.length - 1));
};
$('chart').onpointerleave = $('chart').onblur = leave;
$('chart').onkeydown = (e) => {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!by || !chart) return;
  e.preventDefault();
  point(Math.min(Math.max($('tip').hidden ? chart.at : chart.at + by, 0), points.length - 1));
};

// --- Splits and cases ---

function showSplits(chosen) {
  const s = splits(chosen);
  $('splitsEmpty').hidden = s.count > 0;
  $('splits').hidden = s.count === 0;
  if (!s.count) return;
  $('splitsNote').textContent = s.count === chosen.length ? '' : `From the ${s.count} of ${chosen.length} solves that have a breakdown.`;
  $('splitsNote').hidden = s.count === chosen.length;
  $('splitBar').replaceChildren(...STEPS.flatMap((name, i) => {
    if (!s.ms[i]) return [];
    const el = make('div', { className: `step${i}`, title: `${name}: ${format(s.ms[i])}` });
    el.style.flexGrow = s.ms[i];
    return [el];
  }));
  $('splitRows').replaceChildren(...STEPS.map((name, i) => make('tr', {},
    make('th', { scope: 'row' }, make('i', { className: `step${i}` }), name),
    make('td', { textContent: format(s.ms[i]) }), make('td', { textContent: `${Math.round(s.share[i] * 100)}%` }), make('td', { textContent: s.moves[i].toFixed(1) }))));
}

function showCases(kind, chosen) {
  const list = cases(chosen, kind), set = kind.toUpperCase();
  $(`${kind}Empty`).hidden = list.length > 0;
  $(`${kind}Table`).hidden = list.length === 0;
  $(`${kind}More`).hidden = list.length <= 8;
  $(`${kind}More`).textContent = showAll[kind] ? 'Show fewer' : `Show all ${list.length}`;
  $(`${kind}Rows`).replaceChildren(...(showAll[kind] ? list : list.slice(0, 8)).map((c) => {
    const name = make('button', { className: 'case', title: 'Show the algorithm' }, picture(set, c.name), caseTitle(set, c.name));
    name.onclick = () => openCase(set, c.name);
    return make('tr', {}, make('th', { scope: 'row' }, name), make('td', { textContent: format(c.ms) }),
      make('td', { textContent: format(c.pause) }), make('td', { textContent: c.pause === null ? '–' : format(c.ms - c.pause) }), make('td', { textContent: c.seen }));
  }));
}
for (const kind of ['oll', 'pll']) $(`${kind}More`).onclick = () => { showAll[kind] = !showAll[kind]; render(); };
for (const b of document.querySelectorAll('[data-range]')) b.onclick = () => { range = Number(b.dataset.range); render(); };

addEventListener('hashchange', render); // runs after library.js has switched pages
let lastWidth = 0;
new ResizeObserver(() => {
  const w = $('chart').clientWidth;
  if (w && w !== lastWidth) { lastWidth = w; if (solves.length) drawChart(); }
}).observe($('chart'));
