// Reads full cube notation (R, r, M, x, ...) and turns it into plain face turns.
import { SOLVED, stickers, dot, applyMove, turn } from './cube.js';

const AXIS = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
const faceOf = (v) => Object.keys(AXIS).find((f) => dot(AXIS[f], v) === 1);
const amount = (m) => (m.includes('2') ? 2 : m.includes("'") ? 3 : 1);
const suffix = ['', '', '2', "'"];

// A wide or slice turn is face turns plus a turn of the whole cube: [face, direction] and [axis, direction].
const PARTS = {
  M: { faces: [['R', 1], ['L', -1]], spin: ['R', -1] },
  E: { faces: [['U', 1], ['D', -1]], spin: ['U', -1] },
  S: { faces: [['F', -1], ['B', 1]], spin: ['F', 1] },
  x: { faces: [], spin: ['R', 1] }, y: { faces: [], spin: ['U', 1] }, z: { faces: [], spin: ['F', 1] },
};
const OPPOSITE = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' };
for (const f of 'URFDLB') {
  PARTS[f] = { faces: [[f, 1]] };
  PARTS[f.toLowerCase()] = { faces: [[OPPOSITE[f], 1]], spin: [f, 1] };
}

/** Any algorithm as face turns only, named as seen by someone who never turns the whole cube. */
export function toFaceTurns(alg) {
  let hold = Object.fromEntries('URFDLB'.split('').map((f) => [f, AXIS[f]])); // where each face now points
  const out = [];
  for (const m of alg.split(/\s+/).filter(Boolean)) {
    const part = PARTS[m[0]];
    if (!part || !/^[A-Za-z](2'?|')?$/.test(m)) throw new Error(`Unknown move ${m}`);
    const n = amount(m);
    for (const [f, dir] of part.faces) out.push(faceOf(hold[f]) + suffix[(((dir * n) % 4) + 4) % 4]);
    if (part.spin) {
      const axis = hold[part.spin[0]];
      for (let i = (((part.spin[1] * n) % 4) + 4) % 4; i > 0; i--) {
        // Turning the cube clockwise means the names move the other way round it.
        hold = Object.fromEntries(Object.entries(hold).map(([f, v]) => [f, turn(turn(turn(v, axis), axis), axis)]));
      }
    }
  }
  return out;
}
export const run = (moves, state = SOLVED) => moves.reduce(applyMove, state);

/** The same position seen with the cube turned so that face `down` is on the bottom, relabelled to match. */
export function withBottom(state, down) {
  const spins = { D: '', U: 'xx', F: 'xxx', B: 'x', R: 'z', L: 'zzz' }[down];
  const move = (v) => [...spins].reduce((w, s) => turn(w, s === 'x' ? AXIS.R : AXIS.F), v);
  const at = new Map(stickers.map((s, i) => [[...s.p, ...s.n].map((v) => v + 0).join(), i]));
  const out = [];
  stickers.forEach((s, i) => { out[at.get([...move(s.p), ...move(s.n)].map((v) => v + 0).join())] = faceOf(move(AXIS[state[i]])); });
  return out.join('');
}
