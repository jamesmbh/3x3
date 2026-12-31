// Small helpers for lists of face turns.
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

/** Turns that undo `off`; empty when on track or halfway through `next`, a double turn. */
export function wayBack(off, next) {
  const left = simplify(off);
  if (left.length === 1 && next?.includes('2') && left[0][0] === next[0]) return [];
  return undo(off);
}

// You hold the cube with yellow on top and orange in front. The cube itself always calls white "up" and green "front".
const HELD = { U: 'D', D: 'U', F: 'L', L: 'F', R: 'B', B: 'R' };
/** Swaps a turn between how the cube names it and how the person holding it does. Works both ways. */
export const flip = (move) => HELD[move[0]] + move.slice(1);
