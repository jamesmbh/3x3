// Solve history in a plain file, so clearing browser data can't erase it.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const documents = path.join(homedir(), 'Documents');
export const file = process.env.SOLVES_FILE
  || path.join(existsSync(documents) ? documents : homedir(), 'Cube Timer', 'solves.json');

export function read() {
  let text;
  try { text = readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  try {
    const list = JSON.parse(text);
    if (Array.isArray(list)) return list;
  } catch { /* handled below */ }
  // Never overwrite a file we can't understand; set it aside instead.
  const aside = file.replace(/\.json$/, '') + `-damaged-${Date.now()}.json`;
  renameSync(file, aside);
  console.error(`Couldn't read the saved solves. The old file was kept as ${aside}`);
  return [];
}

const valid = (s) => s && Number.isFinite(s.date) && Number.isFinite(s.ms) && typeof s.scramble === 'string';

/** Adds or updates solves (matched by date) and removes others, then returns the full list. */
export function change({ upsert = [], remove = [] }) {
  if (!Array.isArray(upsert) || !Array.isArray(remove) || !upsert.every(valid)) throw new TypeError('Bad solve data');
  const byDate = new Map(read().map((s) => [s.date, s]));
  for (const s of upsert) byDate.set(s.date, s);
  for (const d of remove) byDate.delete(d);
  const list = [...byDate.values()].sort((a, b) => a.date - b.date);
  mkdirSync(path.dirname(file), { recursive: true });
  // Write a copy first, so a crash halfway can't leave a half-written history.
  writeFileSync(file + '.tmp', JSON.stringify(list, null, 1));
  renameSync(file + '.tmp', file);
  return list;
}
