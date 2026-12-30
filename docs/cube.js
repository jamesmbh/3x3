// Cube state as a 54-character facelet string (URFDLB, row by row), plus how each turn changes it.
export const SOLVED = [...'URFDLB'].map((f) => f.repeat(9)).join('');

// Sticker position p and outward normal n. x = right, y = up, z = towards you.
const faces = {
  U: (r, c) => ({ p: [c - 1, 1, r - 1], n: [0, 1, 0] }),
  R: (r, c) => ({ p: [1, 1 - r, 1 - c], n: [1, 0, 0] }),
  F: (r, c) => ({ p: [c - 1, 1 - r, 1], n: [0, 0, 1] }),
  D: (r, c) => ({ p: [c - 1, -1, 1 - r], n: [0, -1, 0] }),
  L: (r, c) => ({ p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }),
  B: (r, c) => ({ p: [1 - c, 1 - r, -1], n: [0, 0, -1] }),
};
export const stickers = [...'URFDLB'].flatMap((f) =>
  Array.from({ length: 9 }, (_, i) => faces[f](Math.floor(i / 3), i % 3)));
const key = (s) => [...s.p, ...s.n].map((v) => v + 0).join();
const indexOf = new Map(stickers.map((s, i) => [key(s), i]));

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// Quarter turn clockwise, seen from outside along the axis.
const turn = (v, axis) => {
  const c = cross(v, axis), d = dot(v, axis);
  return [0, 1, 2].map((i) => c[i] + axis[i] * d);
};

const destination = {};
for (const f of 'URFDLB') {
  const axis = faces[f](1, 1).n;
  destination[f] = stickers.map((s, i) =>
    dot(s.p, axis) === 1 ? indexOf.get(key({ p: turn(s.p, axis), n: turn(s.n, axis) })) : i);
}

export function applyMove(state, move) {
  const map = destination[move[0]];
  if (!map) return state;
  const times = move.includes('2') ? 2 : move.includes("'") ? 3 : 1;
  for (let t = 0; t < times; t++) {
    const next = [];
    for (let i = 0; i < 54; i++) next[map[i]] = state[i];
    state = next.join('');
  }
  return state;
}

// The cube reports x = right, y = back, z = up; convert to our axes.
export const fromCube = ({ x, y, z, w }) => ({ x, y: z, z: -y, w });
export const conjugate = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
export const multiply = (a, b) => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

const mix = (a, b, t) => {
  // q and -q are the same rotation; flip so we always take the short way round.
  const s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
  const q = { x: a.x + (s * b.x - a.x) * t, y: a.y + (s * b.y - a.y) * t, z: a.z + (s * b.z - a.z) * t, w: a.w + (s * b.w - a.w) * t };
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
};

// The cube sends only about 10 orientation readings a second, unevenly spaced.
// Two easing stages turn those jumps into steady motion. Higher tau (ms) = smoother but laggier.
export class Smoother {
  constructor(q, tau = 60) { this.target = this.middle = this.shown = q; this.tau = tau; }
  step(dt) {
    const t = 1 - Math.exp(-dt / this.tau);
    this.middle = mix(this.middle, this.target, t);
    this.shown = mix(this.shown, this.middle, t);
    return this.shown;
  }
}

// CSS has y pointing down, so mirror the rotation before writing the matrix.
export function toCss({ x, y, z, w }) {
  const n = Math.hypot(x, y, z, w) || 1;
  x = -x / n; y /= n; z = -z / n; w /= n;
  return `matrix3d(${[
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1].map((v) => v.toFixed(5)).join()})`;
}
