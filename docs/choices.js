// Which algorithm you use for each case. The library itself is changed to match, so every page shows and follows yours.
import { ALTERNATIVES } from './alternatives.js';
import { LIBRARY } from './cases.js';

const KEY = 'cube-timer-algorithms';
const all = new Map(); // 'OLL 21' -> its case and every algorithm for it, the usual one first
for (const set of Object.keys(LIBRARY)) for (const c of LIBRARY[set]) all.set(`${set} ${c.name}`, { c, set, algs: [c.alg, ...ALTERNATIVES[set][c.name]] });

const clean = (list) => Object.fromEntries(Object.entries(list ?? {}).filter(([key, v]) => all.has(key) && Array.isArray(v) && typeof v[0] === 'string' && Number.isFinite(v[1])));
function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch { return {}; }
}
let chosen = {}; // 'OLL 21' -> [algorithm, when it was picked]

function apply(list) {
  chosen = list;
  const changed = new Set();
  for (const [key, { c, set, algs }] of all) {
    const alg = algs.includes(chosen[key]?.[0]) ? chosen[key][0] : algs[0];
    if (alg === c.alg) continue;
    c.alg = alg;
    ALTERNATIVES[set][c.name] = algs.filter((a) => a !== alg);
    changed.add(key);
  }
  // Pages update what they show. The detail lists the cases that changed.
  if (changed.size) document.dispatchEvent(new CustomEvent('algorithms', { detail: changed }));
}
apply(load());
addEventListener('storage', (e) => { if (e.key === KEY) apply(load()); }); // picked in another tab

export const read = () => chosen;
export function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (err) { console.error(err); }
  apply(list);
}
/** Takes in choices from another device. For each case the latest one counts. */
export function merge(theirs) {
  const out = { ...chosen };
  for (const [key, v] of Object.entries(clean(theirs))) if (!out[key] || v[1] > out[key][1]) out[key] = v;
  return out;
}
export function pick(set, name, alg) {
  write({ ...chosen, [`${set} ${name}`]: [alg, Date.now()] });
  document.dispatchEvent(new CustomEvent('algorithm-picked'));
}
