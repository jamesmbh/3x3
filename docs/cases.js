// Recognises algorithm cases from a cube position, whichever way the top layer is turned.
import { SOLVED, stickers } from './cube.js';
import { OLL, PLL, F2L } from './algs.js';
import { run, toFaceTurns, withBottom } from './notation.js';
import { simplify, undo } from './moves.js';

const U4 = [[], ['U'], ['U2'], ["U'"]];
const top = stickers.map((s, i) => i).filter((i) => stickers[i].p[1] === 1);
export const twoLayersDone = (state) => stickers.every((s, i) => s.p[1] === 1 || state[i] === SOLVED[i]);
const topDone = (state) => stickers.every((s, i) => s.n[1] !== 1 || state[i] === 'U');

const smallest = (list) => list.reduce((a, b) => (a < b ? a : b));
/** Which top stickers face up, up to turning the top layer. */
export const ollKey = (state) => smallest(U4.map((u) => { const s = run(u, state); return top.map((i) => (s[i] === 'U' ? 1 : 0)).join(''); }));
/** How top pieces are arranged, up to turning the top layer before or after. */
const SIDES = 'FRBL';
export const pllKey = (state) => smallest(U4.flatMap((u) => {
  const s = run(u, state);
  return [0, 1, 2, 3].map((k) => top.map((i) => (s[i] === 'U' ? 'U' : SIDES[(SIDES.indexOf(s[i]) + k) % 4])).join(''));
}));
/** Where the front-right pair is, up to turning the top layer. */
const PAIR = ['DFR', 'FR'];
const pieces = (() => {
  const at = new Map();
  stickers.forEach((s, i) => { const k = s.p.join(); at.set(k, [...(at.get(k) ?? []), i]); });
  return [...at.values()];
})();
/** For each sticker, all stickers of the piece it is on. */
export const pieceAt = stickers.map((s, i) => pieces.find((p) => p.includes(i)));
export const f2lKey = (state) => smallest(U4.map((u) => {
  const s = run(u, state);
  return pieces.map((p) => (PAIR.includes(p.map((i) => s[i]).sort().join('')) ? p.map((i) => s[i]).join('') : '-')).join('|');
}));

const entry = (set, name, alg, key) => {
  const turns = simplify(toFaceTurns(alg));
  const setup = undo(turns);
  const state = run(setup);
  return { set, name, alg, setup: setup.join(' '), state, key: key(state) };
};
const build = (set, algs, key) => Object.entries(algs).map(([name, alg]) => entry(set, name, alg, key));
export const LIBRARY = { OLL: build('OLL', OLL, ollKey), PLL: build('PLL', PLL, pllKey), F2L: build('F2L', F2L, f2lKey) };

const lookup = (list) => new Map(list.map((c) => [c.key, c.name]));
const ollByKey = lookup(LIBRARY.OLL), pllByKey = lookup(LIBRARY.PLL);

/** Names the OLL and PLL cases of a solve, given the cube when each step began. 'skip' if there was nothing to do. */
export function nameCases(face, ollStart, pllStart) {
  const o = withBottom(ollStart, face), p = withBottom(pllStart, face);
  return {
    oll: !twoLayersDone(o) ? null : topDone(o) ? 'skip' : ollByKey.get(ollKey(o)) ?? null,
    pll: !twoLayersDone(p) || !topDone(p) ? null : pllKey(p) === pllKey(SOLVED) ? 'skip' : pllByKey.get(pllKey(p)) ?? null,
  };
}

/** The OLL or PLL case the cube is on right now, whichever side the cross is on, or null. */
export function caseNow(state) {
  for (const face of 'URFDLB') {
    const { oll, pll } = nameCases(face, state, state);
    if (oll && oll !== 'skip') return { set: 'OLL', name: oll };
    if (pll && pll !== 'skip') return { set: 'PLL', name: pll };
  }
  return null;
}
