// Works out how far into an algorithm someone is, from their latest turns. No page or Bluetooth code in here.
import { SOLVED, applyMove, conjugate, multiply, stickers } from './cube.js';
import { run, toFaceTurns } from './notation.js';
import { flip, undo } from './moves.js';

const LONGEST = 40; // quarter turns to look back through
const FACES = [...'URFDLB'];
// The 24 ways to hold the cube, each as: how someone holding it that way names each face.
export const HOLDS = ['', 'x', 'x2', "x'", 'z', "z'"].flatMap((tilt) => ['', 'y', 'y2', "y'"].map((spin) => (
  Object.fromEntries(FACES.map((f) => [toFaceTurns(`${tilt} ${spin} ${f}`)[0], f])))));
const sameHold = (a, b) => a.U === b.U && a.F === b.F;
/** How someone who starts out in the usual hold is holding the cube after these rotations. */
const holdAfter = (rotations) => {
  const named = Object.fromEntries(FACES.map((f) => [toFaceTurns(`${rotations} ${f}`.trim())[0], f]));
  return HOLDS.find((h) => sameHold(h, named));
};
/** Would someone who is to start the algorithm in this hold be holding the cube like `held` at its first turn? */
const starts = (path, hold, held) => hold === held
  || (path.lead !== HOLDS[0] && FACES.every((f) => path.lead[hold[f]] === held[f])); // it begins by turning the whole cube
const AXIS = Object.fromEntries(FACES.map((f, i) => [f, stickers[i * 9 + 4].n]));
/** The hold for a cube turned by `q` from yellow on top and orange in front, or null when it is too tilted to tell. */
export function holdOf(q) {
  const named = {};
  for (const f of FACES) {
    const [x, y, z] = AXIS[flip(f)], v = multiply(multiply(q, { x, y, z, w: 0 }), conjugate(q));
    const at = FACES.find((g) => AXIS[g][0] * v.x + AXIS[g][1] * v.y + AXIS[g][2] * v.z > 0.76); // within about 40 degrees
    if (!at) return null;
    named[f] = flip(at);
  }
  return HOLDS.find((h) => FACES.every((f) => h[f] === named[f])) ?? null;
}
const times = (face, n) => (n ? [face + ['', '', '2', "'"][n]] : []);

/** Every position along an algorithm. Going by position, the order of R and L in an M turn doesn't matter, nor do undone mistakes. */
function positions(alg) {
  const tokens = alg.split(' '), full = new Map(), partly = new Map();
  let turned = 0;
  const marks = [{ done: 0, turned: 0, before: [] }];
  tokens.forEach((t, i) => {
    const moves = toFaceTurns(tokens.slice(0, i + 1).join(' ')), { before } = marks.at(-1);
    if (moves.length > before.length) turned++;
    marks.push({ done: i + 1, turned, before: moves });
    if (turned) full.set(run(undo(moves)), { done: i + 1, turned });
  });
  // Halfway through a double, wide or slice turn counts as the turn before it.
  for (let i = 1; i < marks.length; i++) {
    const last = marks[i - 1], added = marks[i].before.slice(last.before.length);
    if (!last.turned || !added.length) continue;
    const [a, b] = added.map((m) => m[0]);
    for (let p = 0; p < 4; p++) for (let q = 0; q < (b ? 4 : 1); q++) {
      if (!p && !q) continue;
      const state = run(undo([...last.before, ...times(a, p), ...(b ? times(b, q) : [])]));
      if (!full.has(state)) partly.set(state, { done: last.done, turned: last.turned });
    }
  }
  const first = tokens.findIndex((t) => !/^[xyz]/.test(t));
  return { alg, lead: holdAfter(tokens.slice(0, first).join(' ')), count: tokens.length, turned, at: new Map([...partly, ...full]) };
}

/** What these turns do, as the position they would solve. */
const effect = (turns, hold) => turns.reduceRight((state, m) => applyMove(state, hold[m[0]] + (m.length > 1 ? '' : "'")), SOLVED);
/** What part of these turns went along with the algorithm? A slip that was taken back only costs a little. */
const share = (path, hold, turns) => turns.filter((m, i) => i === 0 || path.at.has(effect(turns.slice(0, i + 1), hold))).length / turns.length;
/** Do these turns go through the algorithm from its first move to its end, give or take lining up the top layer? */
const follows = (path, hold, turns) => path.at.get(effect(turns, hold))?.turned >= path.turned - 2 && share(path, hold, turns) === 1;

/**
 * For each hold, the position that the latest 1, 2, 3... of these turns would solve, and how many of the latest turns
 * cancel out. Every follower that saw the same turns shares the answer, so that a whole page of them keeps up.
 */
const walks = new Map();
function walk(turns) {
  const key = turns.join(' ');
  let found = walks.get(key);
  if (found) return found;
  let undone = 0;
  const paths = HOLDS.map((hold) => {
    let state = SOLVED;
    return turns.map((_, i) => {
      const m = turns.at(-1 - i);
      state = applyMove(state, hold[m[0]] + (m.length > 1 ? '' : "'"));
      if (state === SOLVED) undone = Math.max(undone, i + 1);
      return state;
    });
  });
  if (walks.size > 5) walks.clear();
  walks.set(key, found = { paths, undone });
  return found;
}

export class Follower {
  /** The first algorithm is the one to show when it isn't clear yet which one it is. */
  constructor(algs, setup) {
    this.algs = algs.map(positions);
    this.setup = positions(setup);
    this.known = new Set([...this.algs, this.setup].flatMap((path) => [...path.at.keys()]));
    this.clear();
  }

  clear() {
    this.turns = [];
    this.helds = [];
    this.didSetup = false; // are the latest turns the setup?
    this.wasSetup = false; // was the setup the last thing finished?
    this.show(null);
  }

  /** `alg` is the one being done, and `done` and `setupDone` how many moves of it and of the setup are finished. */
  show(match) {
    const onSetup = match?.path === this.setup;
    this.match = match;
    this.alg = (onSetup || !match ? this.algs[0] : match.path).alg;
    this.done = onSetup ? 0 : match?.done ?? 0;
    this.setupDone = (onSetup ? match.done : match?.setupDone) ?? 0;
  }

  /** How many moves of one of the algorithms are finished. Several can be the same turns, written for another hold. */
  doneOf(alg) {
    if (alg === this.alg || !this.match) return alg === this.alg ? this.done : 0;
    const path = this.algs.find((p) => p.alg === alg), { state, hold, turns } = this.match, done = path?.at.get(state)?.done;
    return done && share(path, hold, turns) >= 0.75 ? done : 0; // they all end in the same position, so look at the way there
  }

  /**
   * Were these turns the setup, give or take lining up the top layer? Then they aren't a go at the case.
   * Some algorithms for a case are the very same turns as its setup. Read the way the cube is held,
   * they count as the setup on screen the first time, and as a go after that.
   */
  isSetup(match, turns) {
    const { setup, algs } = this;
    if (match?.path !== setup || match.turned < setup.turned - 2 || share(setup, match.hold, turns) < 0.75) return false;
    if (match.expected && !this.wasSetup) return !follows(algs[0], match.hold, turns);
    return !algs.some((path) => HOLDS.some((hold) => follows(path, hold, turns)));
  }

  /**
   * One quarter turn, named as someone with yellow on top and orange in front would. `held` is how the cube was
   * held just before it. Only the start of an algorithm goes by that, as M and wide turns change it along the way.
   */
  turn(move, held = HOLDS[0]) {
    this.turns = [...this.turns.slice(1 - LONGEST), move];
    this.helds = [...this.helds.slice(1 - LONGEST), held];
    const midway = this.turns.length > 1 && this.match?.turned >= 3;
    const either = !midway || this.setupDone > 0; // some setups start like the algorithm, so both go green until they differ
    // When several fit, the first one counts. Partway through, that is whatever you were already doing.
    const [main, ...others] = this.algs, { setup } = this;
    const paths = !midway ? [main, setup, ...others] : this.match.path === setup ? [setup, main, ...others] : [main, ...others, setup];
    const { paths: states, undone } = walk(this.turns);
    let best = null;
    for (const [h, hold] of HOLDS.entries()) {
      for (let n = 1; n <= this.turns.length; n++) {
        const state = states[h][n - 1];
        if (!this.known.has(state)) continue;
        if (best && (n < best.n || (n === best.n && best.rank === 2))) continue;
        for (const path of paths) {
          const at = path.at.get(state);
          if (!at) continue;
          const expected = starts(path, hold, this.helds.at(-n));
          // A few moves fit almost anything, so early on only the exact moves on screen count. Holding the cube
          // another way or doing another algorithm shows once it is clear.
          const rank = !expected ? 0 : path === main || path === setup ? 2 : 1;
          if ((rank < 2 && at.turned < 4) || (n === best?.n && rank <= best.rank)) continue;
          best = { ...at, state, n, path, hold, expected, rank, setupDone: path === main && either ? setup.at.get(state)?.done : 0 };
          break;
        }
      }
    }
    // Turning L' and then L back is no start, even when the algorithm starts with L.
    if (best?.turned < 3 && undone > best.n) best = null;
    if (best) best.turns = this.turns.slice(-best.n);
    this.show(best);
    this.didSetup = this.isSetup(best, this.turns.slice(-best?.n));
    if (this.didSetup && best.done === setup.count) { // the algorithm comes next, from scratch
      this.turns = [];
      this.helds = [];
      this.wasSetup = true;
    }
  }

  /** The case just got solved: the rest of the algorithm, if any, only lines up the top layer. */
  finish() {
    const { match } = this;
    this.clear();
    if (!match || match.turned < match.path.turned - 2) return;
    const path = match.path === this.setup ? this.algs[0] : match.path; // the same turns as the setup
    this.show({ ...match, path, done: path.count, setupDone: 0 });
  }
}
