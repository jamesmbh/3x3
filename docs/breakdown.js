// Splits a solve into the CFOP steps: cross, first two layers, last-layer colours (OLL), last-layer positions (PLL).
import { SOLVED, stickers, dot } from './cube.js';
import { nameCases } from './cases.js';

export const STEPS = ['Cross', 'F2L', 'OLL', 'PLL'];

// For a cross on each face, the stickers that must be right for each step.
const checks = [...'URFDLB'].map((face, i) => {
  const axis = stickers[i * 9 + 4].n;
  const pick = (test) => stickers.flatMap((s, j) => (test(s) ? [j] : []));
  const edge = (s) => dot(s.p, s.p) === 2;
  return {
    face,
    cross: pick((s) => dot(s.p, axis) === 1 && edge(s)),
    twoLayers: pick((s) => dot(s.p, axis) >= 0),
    top: pick((s) => dot(s.n, axis) === -1),
  };
});
const right = (state, list) => list.every((i) => state[i] === SOLVED[i]);

/**
 * `states` holds the cube before the first turn, then after every turn; the last one is solved.
 * Returns the cross face and, per step, the index into `states` where that step was finished.
 */
export function findSteps(states) {
  const last = states.length - 1;
  let found = null;
  for (const c of checks) {
    const f2l = states.findIndex((s) => right(s, c.twoLayers));
    const cross = states.findIndex((s) => right(s, c.cross));
    // The cross side is the one whose two layers were finished first.
    if (!found || f2l < found.ends[1] || (f2l === found.ends[1] && cross < found.ends[0])) {
      const oll = states.findIndex((s, i) => i >= f2l && right(s, c.twoLayers) && right(s, c.top));
      found = { face: c.face, ends: [cross, f2l, oll, last] };
    }
  }
  return found;
}

/** `times[i]` is when turn i happened, counted from the first turn. */
export function breakdown(states, times) {
  const { face, ends } = findSteps(states);
  const at = (i) => (i === 0 ? 0 : times[i - 1]);
  return {
    face,
    ms: ends.map((end, i) => Math.max(0, at(end) - (i ? at(ends[i - 1]) : 0))),
    ends,
    ...nameCases(face, states[ends[1]], states[ends[2]]),
  };
}
