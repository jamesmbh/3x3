// Draws the 3D cube on a canvas and animates its turns.
import { stickers, dot } from './cube.js';

const PIECE = 70, HALF = PIECE / 2; // pixels
const EYE = 1100; // how far away the viewer is
const TURN_MS = 170; // one turn when nothing is waiting; turns speed up when more are
const MOST_WAITING = 5; // further behind than this, skip ahead
const COLOR = { U: '#f7f7f4', R: '#d42a2a', F: '#18a34a', D: '#f6d21f', L: '#f57c14', B: '#1f5fd0' };
const BODY = '#111';
const AXIS = Object.fromEntries([...'URFDLB'].map((f, i) => [f, stickers[i * 9 + 4].n]));
const still = matchMedia('(prefers-reduced-motion: reduce)');

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
/** A flat square: middle, outward direction, and the two directions along its sides. */
function square(middle, n) {
  const u = n[1] ? [1, 0, 0] : [0, 1, 0];
  return { middle, n, u, v: cross(n, u) };
}
const corners = (s, half) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => add(add(s.middle, s.u, a * half), s.v, b * half));
/** A square with its corners cut back, as [corner, point before it, point after it] for rounding. */
const rounded = (s, half, r) => {
  const at = (a, b) => add(add(s.middle, s.u, a), s.v, b), h = half, k = half - r;
  return [[at(h, h), at(k, h), at(h, k)], [at(h, -h), at(h, -k), at(k, -h)], [at(-h, -h), at(-k, -h), at(-h, -k)], [at(-h, h), at(-h, k), at(-k, h)]];
};
const tiles = stickers.map((s) => {
  const flat = square(add(s.p.map((v) => v * PIECE), s.n, HALF), s.n);
  return { ...flat, p: s.p, plate: corners(flat, HALF), label: rounded(flat, HALF - 3.5, 6) };
});
// The black insides you see while a layer is turning: one faces out of the part that stays, one out of the layer.
const walls = Object.fromEntries(Object.entries(AXIS).map(([f, axis]) => {
  const at = axis.map((v) => v * HALF), back = axis.map((v) => -v);
  return [f, [axis, back].map((n) => { const flat = square(at, n); return { ...flat, plate: corners(flat, HALF * 3) }; })];
}));

/** Rotation as three rows, from a quaternion. */
function matrix({ x, y, z, w }) {
  const n = Math.hypot(x, y, z, w) || 1;
  x /= n; y /= n; z /= n; w /= n;
  return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
}
const times = (a, b) => a.map((row) => [0, 1, 2].map((k) => row[0] * b[0][k] + row[1] * b[1][k] + row[2] * b[2][k]));
const turned = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];

export function cubeView(canvas) {
  const ctx = canvas.getContext('2d');
  let width = 0, height = 0, shown = '', look = matrix({ x: 0, y: 0, z: 0, w: 1 });
  let queue = [], current = null, last = 0;

  const project = (m, v) => {
    const [x, y, z] = turned(m, v), k = EYE / (EYE - z);
    return [width / 2 + x * k, height / 2 - y * k];
  };
  const faces = (m, s) => { const n = turned(m, s.n), c = turned(m, s.middle); return n[2] * EYE - dot(n, c) > 0; };
  function plate(m, points) {
    ctx.beginPath();
    for (const p of points) ctx.lineTo(...project(m, p));
    ctx.closePath();
    ctx.fill();
    ctx.stroke(); // hides hairlines between neighbours
  }
  /** One solid part of the cube. Its shape has no dents, so skipping what faces away is all it needs. */
  function part(m, list, wall) {
    const visible = list.filter((i) => faces(m, tiles[i]));
    ctx.fillStyle = ctx.strokeStyle = BODY;
    if (wall && faces(m, wall)) plate(m, wall.plate);
    for (const i of visible) plate(m, tiles[i].plate);
    for (const i of visible) {
      ctx.fillStyle = COLOR[shown[i]];
      ctx.beginPath();
      for (const [corner, before, after] of tiles[i].label) {
        ctx.lineTo(...project(m, before));
        ctx.quadraticCurveTo(...project(m, corner), ...project(m, after));
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  const everything = tiles.map((_, i) => i);
  function draw() {
    if (!width || !shown) return;
    ctx.clearRect(0, 0, width, height);
    if (!current) { part(look, everything); return; }
    const { axis, face, layer, rest } = current;
    // Clockwise seen from outside, so a negative angle around the axis.
    const half = (-current.angle * Math.PI) / 360, s = Math.sin(half);
    const spun = times(look, matrix({ x: axis[0] * s, y: axis[1] * s, z: axis[2] * s, w: Math.cos(half) }));
    const [staying, moving] = walls[face];
    const parts = [() => part(look, rest, staying), () => part(spun, layer, moving)];
    if (!faces(look, staying)) parts.reverse(); // whichever is on your side of the cut goes on top
    for (const p of parts) p();
  }

  function start({ move, state }) {
    const face = move[0], axis = AXIS[face];
    const inLayer = (i) => dot(tiles[i].p, axis) === 1;
    const degrees = move.includes('2') ? 180 : move.includes("'") ? -90 : 90;
    // Show the finished colors with the layer turned back, then let it turn into place.
    shown = state;
    current = { face, axis, degrees, angle: -degrees, done: 0, layer: everything.filter(inLayer), rest: everything.filter((i) => !inLayer(i)) };
  }
  function frame(now) {
    if (!current) return;
    current.done += (Math.min(Math.max(now - last, 0), 50) / TURN_MS) * (1 + queue.length);
    last = now;
    while (current && current.done >= 1) {
      const extra = current.done - 1;
      current = null;
      if (queue.length) { start(queue.shift()); current.done = extra; }
    }
    if (current) {
      current.angle = -current.degrees * (1 - Math.sin((current.done * Math.PI) / 2));
      requestAnimationFrame(frame);
    }
    draw();
  }
  /** Shows a state at once, dropping any turns still being drawn. */
  function show(state) {
    queue = [];
    current = null;
    shown = state;
    draw();
  }
  /** Animates one turn that leads to `state`. */
  function turn(move, state) {
    if (still.matches || document.hidden || !AXIS[move[0]] || queue.length >= MOST_WAITING) { show(state); return; }
    if (current) { queue.push({ move, state }); return; }
    start({ move, state });
    last = performance.now();
    draw();
    requestAnimationFrame(frame);
  }
  /** Sets how the whole cube is held. */
  function pose(q) {
    look = matrix(q);
    if (!current) draw(); // a turning layer already draws every frame
  }

  new ResizeObserver(() => {
    const sharp = Math.min(devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * sharp);
    canvas.height = Math.round(height * sharp);
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    draw();
  }).observe(canvas);
  return { show, turn, pose };
}
