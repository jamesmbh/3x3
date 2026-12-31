// Numbers for the Stats page. No page code in here.
import { average, result } from './solve.js';

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const finite = (list) => list.filter((n) => n !== null && Number.isFinite(n));
const lowest = (list) => (finite(list).length ? Math.min(...finite(list)) : null);

/** One point per solve: its time and the average of 5 ending there (null if there is none, Infinity for DNF). */
export const progress = (solves) => solves.map((s, i) => ({
  number: i + 1, date: s.date, time: result(s), ao5: average(solves.slice(Math.max(0, i - 4), i + 1), 5),
  ao12: average(solves.slice(Math.max(0, i - 11), i + 1), 12),
}));

export function summary(solves, points) {
  const timed = solves.filter((s) => s.ms > 0);
  return {
    count: solves.length,
    mean: mean(finite(points.map((p) => p.time))),
    best: lowest(points.map((p) => p.time)),
    ao5: lowest(points.map((p) => p.ao5)),
    ao12: lowest(points.map((p) => p.ao12)),
    speed: mean(timed.map((s) => s.moves / (s.ms / 1000))),
  };
}

/** Average time, share and moves of each step, over the solves that have a breakdown. */
export function splits(solves) {
  const list = solves.filter((s) => s.steps);
  const ms = [0, 1, 2, 3].map((i) => mean(list.map((s) => s.steps.ms[i])));
  const total = ms.reduce((a, b) => a + b, 0);
  return { count: list.length, ms, share: ms.map((m) => (total ? m / total : 0)), moves: [0, 1, 2, 3].map((i) => mean(list.map((s) => s.steps.moves[i]))) };
}

/** Time between finishing the step before and the first turn of step `k`; null if it wasn't recorded. */
function pauseBefore(s, k) {
  if (!s.at) return null;
  const start = s.steps.ms.slice(0, k).reduce((a, b) => a + b, 0);
  const first = s.at.find((t, i) => t > start || (start === 0 && i === 0));
  return first === undefined ? null : Math.min(first - start, s.steps.ms[k]);
}

/** Every OLL ('oll') or PLL ('pll') case met, slowest average first. */
export function cases(solves, kind) {
  const k = kind === 'oll' ? 2 : 3;
  const groups = new Map();
  for (const s of solves) {
    const name = s[kind];
    if (!s.steps || !name || name === 'skip') continue;
    groups.set(name, [...(groups.get(name) ?? []), s]);
  }
  return [...groups].map(([name, list]) => ({
    name,
    seen: list.length,
    ms: mean(list.map((s) => s.steps.ms[k])),
    pause: mean(finite(list.map((s) => pauseBefore(s, k)))),
    moves: mean(list.map((s) => s.steps.moves[k])),
  })).sort((a, b) => b.ms - a.ms);
}
