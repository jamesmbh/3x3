// The Sandbox page: turn freely, see the OLL or PLL case on your cube, and keep a time for every algorithm.
import { SOLVED } from './cube.js';
import { ALTERNATIVES } from './alternatives.js';
import { LIBRARY, caseNow } from './cases.js';
import { Follower } from './follow.js';
import { algorithm, caseTitle as title, picture } from './library.js';
import { flip } from './moves.js';
import { format } from './solve.js';

const $ = (id) => document.getElementById(id);
const KEEP = 25; // turns a case stays up after the cube left it, so it is still there while you do the algorithm
export const active = () => !$('sandboxView').hidden;

const practice = ({ set, name }) => document.dispatchEvent(new CustomEvent('practice', { detail: { set, name, show: true } }));

/** `onDelete(run)` removes a run. */
export function createSandbox({ onDelete }) {
  let runs = [], state = null, connected = false;
  let current = null, follower = null, line = null; // the case on screen
  let left = false, since = 0; // has the cube left that case, and for how many turns, not counting its algorithm

  const midway = () => Boolean(follower) && follower.done >= 2 && follower.done < follower.alg.split(' ').length;

  const same = (a, b) => a?.set === b?.set && a?.name === b?.name;
  function pick(found) {
    if (left && found) follower?.clear(); // back on it, so any algorithm starts from here
    left = false;
    since = 0;
    if (same(found, current)) return;
    current = found;
    follower = line = null;
    $('sandboxPicture').replaceChildren();
    $('sandboxAlg').replaceChildren();
    if (!current) return;
    const { set, name } = current, c = LIBRARY[set].find((x) => x.name === name);
    follower = new Follower([c.alg, ...ALTERNATIVES[set][name]], c.setup);
    $('sandboxPicture').replaceChildren(picture(set, name));
    $('sandboxName').textContent = title(set, name);
    const dd = algorithm(set, c);
    line = dd.querySelector('button');
    $('sandboxAlg').replaceChildren(Object.assign(document.createElement('dt'), { textContent: 'Algorithm' }), dd);
  }

  function show() {
    if (!active()) return;
    $('sandboxHint').textContent = !connected ? 'Connect your cube to start.' : !state ? 'Reading your cube…' : '';
    $('sandboxCard').hidden = !current;
    $('sandboxNone').hidden = Boolean(current) || !state;
    if (line) {
      line.replaceChildren(...follower.alg.split(' ').flatMap((m, i) => [
        Object.assign(document.createElement('span'), { textContent: m, className: i < follower.done ? 'got' : '' }), ' ']));
    }
  }

  function showRuns() {
    const latest = runs.slice(-10).reverse(), last = latest[0];
    $('sandboxTime').textContent = format(last ? last.ms : 0);
    $('sandboxLast').textContent = last ? `${title(last.practice, last.name)}, ${last.moves} moves` : '';
    $('sandboxEmpty').hidden = Boolean(last);
    $('sandboxTable').hidden = !last;
    $('sandboxRows').replaceChildren(...latest.map((run) => {
      const row = document.createElement('tr'), head = document.createElement('th'), name = document.createElement('button');
      const cell = (content) => { const td = document.createElement('td'); td.append(content); return td; };
      name.className = 'case';
      name.title = 'Practice this case';
      name.append(picture(run.practice, run.name), title(run.practice, run.name));
      name.onclick = () => practice({ set: run.practice, name: run.name });
      head.scope = 'row';
      head.append(name);
      const remove = Object.assign(document.createElement('button'), { className: 'small', textContent: 'Delete', onclick: () => onDelete(run) });
      row.append(head, cell(format(run.ms)), cell(run.moves), cell(remove));
      return row;
    }));
  }

  for (const id of ['sandboxName', 'sandboxPractice', 'sandboxPicture']) $(id).onclick = () => { if (current) practice(current); };

  return {
    midway,
    /** `held` is how the cube was held just before the turn, if the gyro knows. */
    turn(newState, event, held) {
      if (state === SOLVED) pick(null); // starting something new
      state = newState;
      follower?.turn(flip(event.move), held);
      // Algorithms can pass through other cases on the way.
      const found = caseNow(state);
      if (found && (!midway() || same(found, current))) pick(found);
      else {
        left = true;
        if (!midway() && ++since > KEEP) pick(null);
      }
      show();
    },
    /** The cube's real state, sent whenever turning pauses. */
    snapshot(newState) {
      const found = newState && caseNow(newState);
      if (newState !== state) pick(found);
      // Turns that happened to match the algorithm of a case you only passed through.
      else if (found && !same(found, current)) pick(found);
      state = newState;
      show();
    },
    connected(yes) { connected = yes; if (!yes) { state = null; pick(null); } show(); },
    update(list) { runs = list; if (active()) showRuns(); },
    open(newState) {
      state = newState;
      pick(null);
      pick(state && caseNow(state));
      showRuns();
      show();
    },
  };
}
