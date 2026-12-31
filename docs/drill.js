// Practising one OLL or PLL case at a time. No page or Bluetooth code in here.
import { SOLVED, applyMove, dot, stickers } from './cube.js';
import { nameCases } from './cases.js';
import { flip, simplify, undo, wayBack } from './moves.js';

/** Is there nothing left to do for this step? Also where every setup starts from, so cases can follow on. */
export const cleared = (set, state) => nameCases('U', state, state)[set.toLowerCase()] === 'skip';

// For each face: the stickers outside the layer opposite it.
const LONGEST = 45; // quarter turns to look back through; the longest algorithms need about 25
const twoLayers = Object.fromEntries([...'URFDLB'].map((f, i) => {
  const axis = stickers[i * 9 + 4].n;
  return [f, stickers.map((s, k) => k).filter((k) => dot(stickers[k].p, axis) !== -1)];
}));

/** Every OLL and PLL these turns end with: `{ n, set, name }`, where the latest `n` turns solve that case. Fewest turns first. */
export function endings(turns) {
  const found = [];
  let state = SOLVED; // the position these turns would solve
  for (let n = 1; n <= Math.min(turns.length, LONGEST); n++) {
    state = applyMove(state, undo([turns.at(-n)])[0]);
    for (const face in twoLayers) {
      if (!twoLayers[face].every((k) => state[k] === SOLVED[k])) continue;
      const { oll, pll } = nameCases(face, state, state);
      if (oll && oll !== 'skip') found.push({ n, set: 'OLL', name: oll });
      else if (pll && pll !== 'skip') found.push({ n, set: 'PLL', name: pll });
      break;
    }
  }
  return found;
}

/**
 * How many of the latest turns solve this case, or 0. It goes by what the turns do, not which turns they are,
 * so any algorithm counts, however the cube is held and whatever came before.
 */
export function repLength(turns, set, name) {
  let state = SOLVED; // the position these turns would solve
  for (let n = 1; n <= Math.min(turns.length, LONGEST); n++) {
    state = applyMove(state, undo([turns.at(-n)])[0]);
    for (const face in twoLayers) {
      if (twoLayers[face].every((k) => state[k] === SOLVED[k]) && nameCases(face, state, state)[set.toLowerCase()] === name) return n;
    }
  }
  return 0;
}

/**
 * With `free` on there is no setup: every time the turns complete the case, that is one run.
 * Otherwise, one attempt: solve (cube isn't ready for a setup) -> setup -> ready -> turning -> next case.
 * `step` is how many setup moves are done.
 */
export class Drill {
  constructor({ timesOf, nextCase, onRun }) {
    Object.assign(this, { timesOf, nextCase, onRun, state: null, current: null, phase: 'solve', step: 0, off: [], free: false });
  }

  /** Starts a case from the library, or the next one in line. */
  load(entry = this.nextCase()) {
    this.current = entry;
    this.turns = [];
    this.begin();
  }

  begin() {
    this.off = [];
    this.step = 0;
    this.phase = this.free ? 'free' : 'solve';
    if (this.free || !this.current || !this.state || !cleared(this.current.set, this.state)) return;
    this.phase = 'setup';
    this.moves = this.current.setup.split(' ').map(flip);
    this.path = [this.state];
    for (const m of this.moves) this.path.push(applyMove(this.path.at(-1), m));
  }

  locate(now) {
    const i = this.path.indexOf(this.state);
    if (i < 0) return false;
    this.step = i;
    this.off = [];
    this.phase = i === this.moves.length ? 'ready' : 'setup';
    if (this.phase === 'ready') this.readyAt = now;
    return true;
  }

  /** One turn from the cube. `state` is the cube after the turn. `setup` says the latest turns were the setup, which isn't a run. */
  turn(state, event, setup = false) {
    this.state = state;
    if (!this.current) return;
    if (this.free) { this.rep(event, setup); return; }
    if (this.phase === 'ready') { this.phase = 'turning'; this.pause = Math.max(0, Math.round(event.timestamp - this.readyAt)); this.turns = []; }
    if (this.phase === 'turning') {
      this.turns.push(event);
      if (cleared(this.current.set, state)) this.finish();
    } else if (this.phase === 'setup' && this.locate(event.timestamp)) this.turns = this.phase === 'ready' ? [] : [...this.turns.slice(1 - LONGEST), event]; // the algorithm may start like the setup
    else if (this.rep(event, setup)) this.load(); // did the algorithm without the setup, which counts too
    else if (this.phase === 'solve') this.begin();
    else if (this.step === 0 && cleared(this.current.set, state)) this.begin(); // only the top layer was lined up
    else {
      this.off.push(event.move);
      if (this.fix.length > 8) this.phase = 'solve';
    }
  }

  /** The cube's own report of its full state, or null when it is gone. */
  snapshot(state, now) {
    if (state === this.state) return;
    this.state = state;
    if (!this.current) return;
    if (this.free) { this.turns = []; return; } // a turn got lost
    if (this.phase !== 'turning') this.turns = [];
    if (this.phase === 'turning' && state) {
      if (cleared(this.current.set, state)) this.finish();
    } else if (!state || this.phase === 'solve' || !this.locate(now)) this.begin();
  }

  /** Turns that lead back to the setup, as the cube names them. */
  get fix() { return wayBack(this.off, this.moves?.[this.step]); }

  /** Adds a turn and records a run if that completes the case. */
  rep(event, setup = false) {
    this.turns = [...this.turns.slice(1 - LONGEST), event];
    if (setup) return false;
    const { set, name } = this.current;
    const n = repLength(this.turns.map((t) => t.move), set, name);
    if (!n) return false;
    const run = this.record(this.turns.slice(-n));
    this.turns = []; // the next one starts from scratch, so no turn counts twice
    this.onRun({ ...run, free: true });
    return true;
  }

  finish() {
    const run = { ...this.record(this.turns), pause: this.pause }; // milliseconds between finishing the setup and the first turn
    this.onRun(run);
    this.load();
  }

  record(turns) { return runOf(this.current, turns, this.timesOf); }
}

/** One finished run of a case from the library. */
export function runOf({ set, name, setup }, turns, timesOf) {
  const at = timesOf(turns), moves = turns.map((t) => flip(t.move));
  return {
    practice: set,
    name,
    ms: at.at(-1),
    moves: simplify(moves).length,
    turns: moves.join(' '), // as named by the person holding it, see flip()
    at,
    scramble: setup,
    date: Date.now(),
  };
}

/** Practice results per case, slowest first. `average` covers the latest five. */
export function practiced(runs, set) {
  const groups = new Map();
  for (const r of runs) if (r.practice === set) groups.set(r.name, [...(groups.get(r.name) ?? []), r]);
  return [...groups].map(([name, list]) => {
    const latest = list.slice(-5);
    return { name, count: list.length, best: Math.min(...list.map((r) => r.ms)), average: latest.reduce((a, r) => a + r.ms, 0) / latest.length };
  }).sort((a, b) => b.average - a.average);
}

/** Rebuilds a practice run from an untrusted backup file. Null if unusable. */
export function cleanRun(r) {
  const number = (n) => Number.isFinite(n) && n >= 0;
  const moves = /^[URFDLB]['2]?( [URFDLB]['2]?)*$/;
  if (!r || !['OLL', 'PLL'].includes(r.practice) || !/^\w{1,5}$/.test(r.name) || ![r.ms, r.moves, r.date].every(number)) return null;
  if (typeof r.scramble !== 'string' || r.scramble.length > 500 || typeof r.turns !== 'string' || r.turns.length > 20000 || !moves.test(r.turns)) return null;
  if (!Array.isArray(r.at) || r.at.length !== r.turns.split(' ').length || !r.at.every(number)) return null;
  const out = { practice: r.practice, name: String(r.name), ms: r.ms, moves: r.moves, pause: number(r.pause) ? r.pause : 0, turns: r.turns, at: [...r.at], scramble: r.scramble, date: r.date, peeked: r.peeked === true };
  if (r.free === true) out.free = true;
  if (r.heard === true) out.heard = true;
  if (typeof r.cube === 'string') out.cube = r.cube.slice(0, 40);
  return out;
}
