// Solve tracking and statistics. No page or Bluetooth code in here.
import { SOLVED, applyMove } from './cube.js';
import { breakdown } from './breakdown.js';
import { simplify, wayBack } from './moves.js';

/** Competition rule: start within 15 seconds; up to 17 costs 2 seconds, later is a DNF. */
export const inspectionPenalty = (ms) => (ms < 15000 ? '' : ms < 17000 ? '+2' : 'DNF');

/**
 * Follows one attempt at a time:
 *   scramble -> ready (scramble done) -> solving -> back to scramble, reporting the solve.
 * With `waits` on, each attempt first sits in 'idle', ignoring turns, until `startScramble` is called.
 * `step` is how many scramble moves are done, or -1 if the cube isn't on the scramble at all.
 */
export class Session {
  /** `nextScramble` returns a list of moves, or null if none is ready yet (then call `newScramble` later). */
  constructor({ timesOf, onSolve, nextScramble, waits = false }) {
    this.waits = waits;
    this.nextScramble = nextScramble;
    this.timesOf = timesOf; // turns -> milliseconds since the first turn, for each turn
    this.onSolve = onSolve;
    this.state = null; // unknown until the cube reports in
    this.own = false; // true: the person mixes the cube up freely and says when it's done
    this.trail = null; // turns since the cube was last solved, or null if that wasn't seen
    this.needsRelease = false; // true: letting go of the timer starts the solve; false: the first turn does
    this.newScramble();
  }

  newScramble(scramble = this.nextScramble() ?? []) {
    this.phase = this.waits ? 'idle' : 'scramble';
    this.scramble = scramble;
    this.path = [SOLVED];
    for (const m of scramble) this.path.push(applyMove(this.path.at(-1), m));
    this.turns = [];
    this.off = [];
    this.inspectFrom = null; // when inspection began, on the same clock as turn timestamps
    this.penalty = '';
    this.step = this.state === SOLVED ? 0 : -1;
    if (this.state === SOLVED) this.trail = [];
  }

  /** From here on, turns count as the scramble. */
  startScramble() {
    if (this.phase !== 'idle' || !this.state || (!this.own && !this.scramble.length)) return;
    this.phase = 'scramble';
    this.off = [];
    this.step = this.state === SOLVED ? 0 : -1;
    this.trail = this.state === SOLVED ? [] : null;
  }

  setOwn(own) {
    this.own = own;
    this.newScramble(this.scramble.length ? this.scramble : undefined);
  }

  /** The turns of a free scramble so far, or null if unknown. */
  get mixed() {
    const moves = this.trail && simplify(this.trail);
    return moves && moves.length <= 150 ? moves : null;
  }

  /** The person finished mixing the cube up. False if there is nothing to solve. */
  doneMixing() {
    if (!this.own || this.phase !== 'scramble' || !this.state || this.state === SOLVED) return false;
    this.phase = 'ready';
    this.start = this.state;
    this.ownScramble = this.mixed;
    return true;
  }

  startInspection(now) {
    if (this.phase === 'ready' && this.inspectFrom === null) this.inspectFrom = now;
  }

  begin(now) {
    this.phase = 'solving';
    if (this.inspectFrom !== null) this.penalty = inspectionPenalty(now - this.inspectFrom);
    this.inspected = this.inspectFrom === null ? null : Math.round(now - this.inspectFrom);
    this.turns = [];
    this.states = [this.own ? this.start : this.path.at(-1)];
    this.startedAt = now;
    this.stoppedAt = null;
    this.byHand = this.needsRelease; // started by hand, so stopped by hand too
    this.gyro = [];
  }

  /** The person let go of the timer. */
  release(now) {
    if (this.phase === 'ready' && this.needsRelease) this.begin(now);
  }

  /** The person hit the timer. If the cube isn't solved yet, its last turn may still be on the way: `finish` a moment later. */
  stop(now) {
    if (this.phase !== 'solving' || !this.byHand || this.stoppedAt !== null) return;
    this.stoppedAt = now;
    if (this.state === SOLVED) this.finish();
  }

  /** How the cube is held (a rotation), kept only when it moved noticeably so recordings stay small. */
  hold(q, now) {
    if (this.phase !== 'solving') return;
    const last = this.gyro.at(-1);
    const dot = last ? Math.abs(last[1] * q.x + last[2] * q.y + last[3] * q.z + last[4] * q.w) / 1000 : 0;
    if (dot > 0.9962) return; // under 10 degrees since the last one kept
    this.gyro.push([Math.max(0, Math.round(now - this.startedAt)), ...[q.x, q.y, q.z, q.w].map((v) => Math.round(v * 1000))]);
  }

  /** One turn from the cube. `state` is the cube after the turn. */
  turn(state, event) {
    this.state = state;
    if (state === SOLVED) this.trail = []; else this.trail?.push(event.move);
    if (this.phase === 'idle') return;
    if (this.phase === 'ready') {
      if (this.needsRelease) this.phase = 'scramble'; // turned too early: a wrong turn to take back
      else this.begin(event.timestamp);
    }
    if (this.phase === 'solving') {
      this.turns.push(event);
      this.states.push(state);
      if (state === SOLVED && (!this.byHand || this.stoppedAt !== null)) this.finish();
      return;
    }
    if (this.own) { this.inspectFrom = null; return; }
    if (this.locate()) return;
    if (this.step >= 0) this.off.push(event.move);
  }

  /** The cube's own report of its full state; it wins if a turn was lost on the way. */
  snapshot(state) {
    const changed = state !== this.state;
    this.state = state;
    if (!changed) return;
    this.trail = state === SOLVED ? [] : null;
    if (this.phase === 'idle') return;
    if (this.phase === 'solving') {
      if (state === SOLVED && this.turns.length && (!this.byHand || this.stoppedAt !== null)) this.finish();
      return;
    }
    this.phase = 'scramble';
    this.inspectFrom = null;
    if (this.own) return;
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
  get fix() { return wayBack(this.off, this.scramble[this.step]); }

  finish() {
    const solved = this.state === SOLVED, full = solved && this.turns.length > 0;
    if (full) this.states[this.states.length - 1] = SOLVED; // a lost last turn is only seen in the snapshot
    // The cube's clock only covers the turns, so add the time from the start to the first one.
    const lead = this.turns.length ? Math.max(0, Math.round(this.turns[0].timestamp - this.startedAt)) : 0;
    let times = this.turns.length ? this.timesOf(this.turns).map((t) => t + lead) : [];
    const ms = this.byHand ? Math.round(this.stoppedAt - this.startedAt) : times.at(-1);
    times = times.map((t) => Math.min(t, ms));
    // An unsolved cube has no steps. The time it took to hit the timer belongs to the last one.
    const split = full ? breakdown(this.states, times) : null;
    if (split) split.ms[3] += ms - times.at(-1);
    if (!solved) this.penalty = this.penalty || !this.oneTurnOff() ? 'DNF' : '+2';
    const solve = {
      ms,
      moves: simplify(this.turns.map((t) => t.move)).length,
      steps: split && {
        face: split.face,
        ms: split.ms,
        moves: split.ends.map((end, i) => simplify(this.turns.slice(i ? split.ends[i - 1] : 0, end).map((t) => t.move)).length),
      },
      oll: split?.oll ?? null,
      pll: split?.pll ?? null,
      // The full recording, so any statistic can be worked out later.
      turns: this.turns.map((t) => t.move).join(' '),
      at: times, // milliseconds after the timer started, one per turn
      inspected: this.inspected, // milliseconds of inspection, or null
      gyro: this.gyro, // [milliseconds, x, y, z, w], rotation times 1000
      scramble: (this.own ? this.ownScramble ?? [] : this.scramble).join(' '),
      date: Date.now(),
      penalty: this.penalty,
    };
    if (this.own) {
      solve.own = true;
      if (!this.ownScramble) solve.start = this.start; // the turns aren't known, so keep the position itself
    }
    this.newScramble(this.own ? this.scramble : undefined);
    this.onSolve(solve);
  }

  /** Stopping one turn short costs 2 seconds in competitions, more is a DNF. */
  oneTurnOff() {
    return [...'URFDLB'].some((f) => ['', '2', "'"].some((n) => applyMove(this.state, f + n) === SOLVED));
  }

  /** Drops the current attempt without recording it. The scramble stays, so it can be tried again. */
  abandon({ stateLost = false } = {}) {
    if (stateLost) this.state = this.trail = null;
    this.newScramble(this.scramble);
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
  const name = (n) => (typeof n === 'string' && /^\w{1,5}$/.test(n) ? n : null);
  if (out.steps) Object.assign(out, { oll: name(s.oll), pll: name(s.pll) });
  if (typeof s.turns === 'string' && s.turns.length < 20000 && /^[URFDLB]['2]?( [URFDLB]['2]?)*$/.test(s.turns)
    && Array.isArray(s.at) && s.at.length === s.turns.split(' ').length && s.at.every(number)) {
    out.turns = s.turns;
    out.at = [...s.at];
    out.inspected = number(s.inspected) ? s.inspected : null;
    out.gyro = Array.isArray(s.gyro) ? s.gyro.filter((g) => Array.isArray(g) && g.length === 5 && g.every(Number.isFinite)).map((g) => [...g]) : [];
  }
  if (s.own === true) out.own = true;
  if (typeof s.start === 'string' && /^[URFDLB]{54}$/.test(s.start)) out.start = s.start;
  if (typeof s.cube === 'string') out.cube = s.cube.slice(0, 40);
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
