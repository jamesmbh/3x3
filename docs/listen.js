// Notices any OLL or PLL algorithm in ordinary turning. No page or Bluetooth code in here.
import { ALTERNATIVES } from './alternatives.js';
import { LIBRARY } from './cases.js';
import { endings, runOf } from './drill.js';
import { HOLDS } from './follow.js';
import { toFaceTurns } from './notation.js';

const AXES = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };
const size = (m) => (m.includes('2') ? 2 : m.includes("'") ? 3 : 1);

/** Writes turns so that the same algorithm always looks the same: slips taken back are gone, and R L equals L R. */
function tidy(turns) {
  const out = [];
  for (const m of turns) {
    if (out.at(-1)?.axis !== AXES[m[0]]) out.push({ axis: AXES[m[0]], by: {} });
    const { by } = out.at(-1);
    by[m[0]] = ((by[m[0]] ?? 0) + size(m)) % 4;
    if (Object.values(by).every((n) => !n)) out.pop();
  }
  return out.map(({ by }) => Object.keys(by).filter((f) => by[f]).sort().map((f) => f + by[f]).join('')).join(' ');
}
const quarters = (alg) => toFaceTurns(alg).flatMap((m) => (m[1] === '2' ? [m[0], m[0]] : [m]));

const known = new Map();
/** Beginnings of algorithms that already contain a whole other one, like OLL 2 from the end of its OLL 45 on. */
const openings = new Set();
/** Learns all algorithms in the library, held every way, with and without the turns that only line up the top layer. */
const lessons = (function* () {
  for (const set of ['OLL', 'PLL']) for (const c of LIBRARY[set]) for (const alg of [c.alg, ...ALTERNATIVES[set][c.name]]) {
    const all = quarters(alg);
    for (let end = all.length; end > all.length - 3; end--) {
      for (const { n } of endings(all.slice(0, end)).filter((h) => h.set === set && h.name === c.name)) {
        const turns = all.slice(end - n, end);
        for (const hold of HOLDS) known.set(tidy(turns.map((m) => hold[m[0]] + m.slice(1))), `${set} ${c.name}`);
      }
    }
    yield;
  }
  for (const set of ['OLL', 'PLL']) for (const c of LIBRARY[set]) for (const alg of [c.alg, ...ALTERNATIVES[set][c.name]]) {
    const all = quarters(alg), whole = `${set} ${c.name}`;
    const holds = (end) => all.slice(0, end).some((_, i) => (known.get(tidy(all.slice(i, end))) ?? whole) !== whole);
    let from = 1;
    while (from < all.length && !holds(from)) from++;
    for (let end = from; end < all.length; end++) for (const hold of HOLDS) openings.add(tidy(all.slice(0, end).map((m) => hold[m[0]] + m.slice(1))));
    yield;
  }
})();
/** A bit at a time, so the page doesn't stall. */
function learn() { if (!lessons.next().done) setTimeout(learn); }

export class Listener {
  /** `onRun(run)` gets each algorithm once it is clear what it was, see `finish`. */
  constructor({ timesOf, onRun }) {
    Object.assign(this, { timesOf, onRun });
    this.clear();
    learn();
  }

  clear() {
    this.turns = [];
    this.hits = [];
  }

  /** One quarter turn from the cube. */
  turn(event) {
    this.turns.push(event);
    const end = this.turns.length, names = new Set(), found = endings(this.turns.slice(-45).map((t) => t.move));
    if (found.length) while (!lessons.next().done); // needed now
    for (const { n, set, name } of found) {
      const listed = known.get(tidy(this.turns.slice(-n).map((t) => t.move))) === `${set} ${name}`;
      const key = `${set} ${name} ${listed}`, start = end - n;
      if (names.has(key)) continue; // extra turns in front that don't matter
      names.add(key);
      // Lining up the top layer afterwards isn't part of it.
      if (!this.hits.some((h) => h.start === start && h.set === set && h.name === name)) this.hits.push({ start, end, set, name, listed });
    }
    if (end > 300) this.finish();
  }

  /** Is there a whole algorithm from the library waiting? */
  get listed() { return this.hits.some((h) => h.listed); }
  /** Is there one, and can't it be the beginning of a longer one? Then there is no need to wait for a pause. */
  get sure() {
    if (!this.listed) return false;
    const latest = this.turns.slice(-45).map((t) => t.move);
    return !latest.some((_, i) => openings.has(tidy(latest.slice(i))));
  }

  /** The latest `n` turns were recorded some other way. */
  taken(n) {
    const from = this.turns.length - n;
    this.hits = this.hits.filter((h) => h.end <= from);
    this.finish();
    this.clear();
  }

  /**
   * Turning has paused, or `sure`: works out which algorithms those were. Some contain others, like OLL 2, which is OLL 45 and
   * then OLL 44. So it picks the ones that explain the most turns, with as few algorithms as possible.
   */
  finish() {
    if (!this.hits.length) { this.turns = this.turns.slice(-45); return; }
    const best = [{ score: 0, picks: [] }];
    for (let end = 1; end <= this.turns.length; end++) {
      best[end] = best[end - 1];
      for (const h of this.hits) {
        if (h.end !== end) continue;
        const before = best[h.start], score = before.score + (end - h.start) * (h.listed ? 1 : 0.5) - 0.01;
        if (score > best[end].score) best[end] = { score, picks: [...before.picks, h] };
      }
    }
    const { picks } = best.at(-1), turns = this.turns;
    this.turns = turns.slice(picks.at(-1).end); // an algorithm may have been started since
    this.hits = [];
    picks.forEach(({ start, end, set, name }, i) => {
      const run = runOf({ set, ...LIBRARY[set].find((c) => c.name === name) }, turns.slice(start, end), this.timesOf);
      this.onRun({ ...run, date: run.date + i, free: true, heard: true }); // the date tells runs apart
    });
  }
}
