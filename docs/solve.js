// Solve tracking and statistics. No page or Bluetooth code in here.
import { SOLVED, applyMove } from './cube.js';
import { breakdown } from './breakdown.js';

const amount = (m) => (m.includes('2') ? 2 : m.includes("'") ? 3 : 1);
const write = (face, n) => face + ['', '', '2', "'"][n];

/** Joins neighbouring turns of the same face: R R -> R2, R R' -> nothing. */
export function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const prev = out.at(-1);
    if (prev?.[0] !== m[0]) { out.push(m); continue; }
    out.pop();
    const n = (amount(prev) + amount(m)) % 4;
    if (n) out.push(write(m[0], n));
  }
  return out;
}
export const undo = (moves) => simplify(moves).reverse().map((m) => write(m[0], 4 - amount(m)));

/** Competition rule: start within 15 seconds; up to 17 costs 2 seconds, later is a DNF. */
export const inspectionPenalty = (ms) => (ms < 15000 ? '' : ms < 17000 ? '+2' : 'DNF');

/**
 * Follows one attempt at a time:
 *   scramble -> ready (scramble done) -> solving -> back to scramble, reporting the solve.
 * `step` is how many scramble moves are done, or -1 if the cube isn't on the scramble at all.
 */
export class Session {
  /** `nextScramble` returns a list of moves, or null if none is ready yet (then call `newScramble` later). */
  constructor({ timesOf, onSolve, nextScramble }) {
    this.nextScramble = nextScramble;
    this.timesOf = timesOf; // turns -> milliseconds since the first turn, for each turn
    this.onSolve = onSolve;
    this.state = null; // unknown until the cube reports in
    this.newScramble();
  }

  newScramble(scramble = this.nextScramble() ?? []) {
    this.phase = 'scramble';
    this.scramble = scramble;
    this.path = [SOLVED];
    for (const m of scramble) this.path.push(applyMove(this.path.at(-1), m));
    this.turns = [];
    this.off = [];
    this.inspectFrom = null; // when inspection began, on the same clock as turn timestamps
    this.penalty = '';
    this.step = this.state === SOLVED ? 0 : -1;
  }

  startInspection(now) {
    if (this.phase === 'ready' && this.inspectFrom === null) this.inspectFrom = now;
  }

  /** One turn from the cube. `state` is the cube after the turn. */
  turn(state, event) {
    this.state = state;
    if (this.phase === 'ready') {
      this.phase = 'solving';
      if (this.inspectFrom !== null) this.penalty = inspectionPenalty(event.timestamp - this.inspectFrom);
      this.turns = [];
      this.states = [this.path.at(-1)];
    }
    if (this.phase === 'solving') {
      this.turns.push(event);
      this.states.push(state);
      if (state === SOLVED) this.finish();
      return;
    }
    if (this.locate()) return;
    if (this.step >= 0) this.off.push(event.move);
  }

  /** The cube's own report of its full state; it wins if a turn was lost on the way. */
  snapshot(state) {
    const changed = state !== this.state;
    this.state = state;
    if (!changed) return;
    if (this.phase === 'solving') {
      if (state === SOLVED && this.turns.length) this.finish();
      return;
    }
    this.phase = 'scramble';
    this.inspectFrom = null;
    if (!this.locate()) { this.step = -1; this.off = []; }
  }

  locate() {
    const i = this.path.indexOf(this.state);
    if (i < 0) return false;
    this.step = i;
    this.off = [];
    this.phase = i > 0 && i === this.scramble.length ? 'ready' : 'scramble';
    return true;
  }

  /** Turns that lead back to the scramble; empty when on track or halfway through a double turn. */
  get fix() {
    const off = simplify(this.off);
    const next = this.scramble[this.step];
    if (off.length === 1 && next?.includes('2') && off[0][0] === next[0]) return [];
    return undo(this.off);
  }

  finish() {
    this.states[this.states.length - 1] = SOLVED; // a lost last turn is only seen in the snapshot
    const times = this.timesOf(this.turns);
    const split = breakdown(this.states, times);
    const solve = {
      ms: times.at(-1),
      moves: simplify(this.turns.map((t) => t.move)).length,
      steps: {
        face: split.face,
        ms: split.ms,
        moves: split.ends.map((end, i) => simplify(this.turns.slice(i ? split.ends[i - 1] : 0, end).map((t) => t.move)).length),
      },
      scramble: this.scramble.join(' '),
      date: Date.now(),
      penalty: this.penalty,
    };
    this.newScramble();
    this.onSolve(solve);
  }

  /** Drops the current attempt without recording it. */
  abandon({ stateLost = false } = {}) {
    if (stateLost) this.state = null;
    this.newScramble();
  }
}

/** Rebuilds a solve from an untrusted backup file, keeping only known, well-formed parts. Null if unusable. */
export function cleanSolve(s) {
  const number = (n) => Number.isFinite(n) && n >= 0;
  const four = (a) => Array.isArray(a) && a.length === 4 && a.every(number);
  if (!s || !number(s.date) || !number(s.ms) || !number(s.moves) || typeof s.scramble !== 'string' || s.scramble.length > 500) return null;
  const out = { ms: s.ms, moves: s.moves };
  if (s.steps && 'URFDLB'.includes(s.steps.face) && s.steps.face.length === 1 && four(s.steps.ms) && four(s.steps.moves)) {
    out.steps = { face: s.steps.face, ms: [...s.steps.ms], moves: [...s.steps.moves] };
  }
  return { ...out, scramble: s.scramble, date: s.date, penalty: ['+2', 'DNF'].includes(s.penalty) ? s.penalty : '' };
}

export const result = (s) => (s.penalty === 'DNF' ? Infinity : s.ms + (s.penalty === '+2' ? 2000 : 0));

/** Competition-style average of the last n: drop best and worst, mean of the rest. Infinity = DNF, null = too few. */
export function average(solves, n) {
  if (solves.length < n) return null;
  const mid = solves.slice(-n).map(result).sort((a, b) => a - b).slice(1, -1);
  return mid.reduce((a, b) => a + b, 0) / mid.length;
}
export const best = (solves) => (solves.length ? Math.min(...solves.map(result)) : null);

export function format(ms) {
  if (ms === null) return '–';
  if (!Number.isFinite(ms)) return 'DNF';
  const cs = Math.floor(ms / 10);
  const m = Math.floor(cs / 6000), rest = ((cs % 6000) / 100).toFixed(2);
  return m ? `${m}:${rest.padStart(5, '0')}` : rest;
}
