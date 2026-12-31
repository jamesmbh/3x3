// The Practice page.
import { Drill, practiced } from './drill.js';
import { SOLVED } from './cube.js';
import { flip } from './moves.js';
import { Follower } from './follow.js';
import { ALTERNATIVES } from './alternatives.js';
import { LIBRARY } from './cases.js';
import { algorithm, caseTitle as title, picture } from './library.js';
import { cases } from './stats.js';
import { format } from './solve.js';

const $ = (id) => document.getElementById(id);
const SETUP = 'cube-timer-practice-setup';
const ORDER = 'cube-timer-practice-order';
const PEEK = 'cube-timer-practice-algorithm';
export const active = () => !$('practiceView').hidden;

/** `onRun(run)` saves a finished run, `onDelete(run)` removes one. */
export function createPractice({ timesOf, onRun, onDelete }) {
  let set = 'OLL', choice = 'all', runs = [], solves = [], queue = [], last = null, connected = false, showAll = false;
  let reps = []; // times since this case was picked
  let peeked = false, startedAt = 0, picked = false, fresh = true, mine = false;

  /** Your time for each case that has one: from practice, or else from solves, without the pause to recognize it. */
  function times() {
    return new Map([...cases(solves, set.toLowerCase()).map((c) => [c.name, c.ms - (c.pause ?? 0)]), ...practiced(runs, set).map((c) => [c.name, c.average])]);
  }
  /** Every case once, in the chosen order. */
  function inOrder() {
    const list = [...LIBRARY[set]], order = $('practiceOrder').value;
    if (order === 'shuffle') {
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    } else if (order !== 'name') {
      const known = times(), way = order === 'slow' ? -1 : 1;
      // Cases without a time come last, by name.
      list.sort((a, b) => known.has(b.name) - known.has(a.name) || (known.has(a.name) ? way * (known.get(a.name) - known.get(b.name)) : 0));
    }
    return list;
  }
  function nextCase() {
    if (single()) return LIBRARY[set].find((c) => c.name === choice);
    if (!queue.length) {
      queue = inOrder();
      if (queue[0] === drill.current && !fresh) queue.push(queue.shift()); // not the same one twice in a row
    }
    return queue.shift();
  }
  const single = () => choice !== 'all';
  const drill = new Drill({
    timesOf, nextCase,
    onRun(run) { reps.push(run.ms); last = { ...run, peeked }; peeked = $('showAlg').checked; onRun(last); },
  });

  // Follows your turns through the algorithm, to show how far you are.
  let follower = null, followed = null, shown = '';
  function follow() {
    if (followed === drill.current) return;
    followed = drill.current;
    follower = followed && new Follower([followed.alg, ...ALTERNATIVES[followed.set][followed.name]], followed.setup);
  }
  function followTurn(state, event, held) {
    follow();
    follower?.turn(flip(event.move), held);
    const count = reps.length;
    drill.turn(state, event, follower?.didSetup);
    follow();
    const recorded = reps.length > count;
    // Turns that belong to this page: the setup, or a timed go at the case.
    mine = follower?.didSetup || drill.phase === 'ready' || drill.phase === 'turning' || (drill.phase === 'setup' && !drill.off.length && drill.step > 0);
    if (recorded) follower?.finish();
    else if (drill.phase === 'ready' || (state === SOLVED && !follower?.didSetup)) follower?.clear(); // a fresh start
  }
  /** Writes moves out as normal text, each with its own class. */
  function moves(id, list, look) {
    $(id).replaceChildren(...list.flatMap((m, i) => [Object.assign(document.createElement('span'), { textContent: m, className: look(i) }), ' ']));
  }
  /** Moves you have done turn green. With the algorithm hidden, only those show up. */
  function showProgress() {
    follow();
    const open = $('showAlg').checked;
    // While you follow the setup step by step, only the setup goes green.
    const done = drill.phase === 'setup' && !drill.off.length && drill.step > 0 ? 0 : follower.done;
    const key = open ? `${set} ${drill.current.name} ${drill.current.alg}` : '';
    if (open && shown !== key) algorithm(set, drill.current, $('practiceAlg'));
    shown = key;
    if (open) $('practiceAlg').paint(done === follower.done ? follower : null);
    else if (done) moves('practiceAlg', follower.alg.split(' ').slice(0, done), () => 'got');
    else moves('practiceAlg', ['Hidden'], () => 'done');
  }

  function choose(newSet, newChoice) {
    set = newSet; choice = newChoice; queue = []; last = null; reps = [];
    drill.free = single() && !$('useSetup').checked; showAll = false; picked = true;
    peeked = $('showAlg').checked;
    fresh = true;
    drill.load();
    fresh = false;
    follower?.clear();
    fillChoices();
    showResults();
    show();
  }
  function fillChoices() {
    $('practiceAll').setAttribute('aria-pressed', !single());
    $('practiceCase').setAttribute('aria-pressed', single());
    $('practiceCase').textContent = single() ? title(set, choice) : 'Pick a case';
    for (const b of document.querySelectorAll('[data-practice]')) b.setAttribute('aria-pressed', b.dataset.practice === set);
  }

  /** Opens or closes the grid of cases. */
  function openPicker(open) {
    $('practicePicker').hidden = !open;
    $('practiceCase').setAttribute('aria-expanded', open);
    if (!open) return;
    $('practicePicker').replaceChildren(...LIBRARY[set].map((c) => {
      const b = document.createElement('button');
      b.append(picture(set, c.name), c.name);
      b.setAttribute('aria-label', title(set, c.name));
      b.setAttribute('aria-pressed', c.name === choice);
      b.onclick = () => { openPicker(false); choose(set, c.name); };
      return b;
    }));
    $('practicePicker').scrollTop = 0;
  }

  function tick() {
    if (drill.phase !== 'turning') return;
    $('practiceTime').textContent = format(performance.now() - startedAt);
    requestAnimationFrame(tick);
  }

  function show() {
    if (!active() || !drill.current) return;
    const { phase, step, current, free } = drill;
    $('setupSwitch').hidden = !single();
    $('practiceOrder').hidden = single();
    $('practiceName').textContent = title(set, current.name);
    $('practicePicture').replaceChildren(picture(set, current.name));
    showProgress();
    moves('practiceSetup', current.setup.split(' '), (i) => (
      (free ? follower.setupDone > i : phase === 'ready' || (phase === 'setup' && step > i)) ? 'got' : phase === 'setup' && step === i && connected ? 'next' : ''));
    const fix = phase === 'setup' ? drill.fix.map(flip) : [];
    let hint, kind = '';
    if (!connected || !drill.state || free || phase === 'turning') hint = '';
    else if (phase === 'solve') hint = 'Solve your cube';
    else if (phase === 'ready') { hint = 'Go'; kind = 'ok'; }
    else if (fix.length) { hint = `Wrong turn, do ${fix.join(' ')}`; kind = 'error'; }
    else hint = '';
    $('practiceHint').textContent = hint;
    $('practiceHint').dataset.kind = kind;
    if (phase === 'turning') {
      if (!startedAt) { startedAt = performance.now(); requestAnimationFrame(tick); }
    } else {
      startedAt = 0;
      $('practiceTime').textContent = phase === 'ready' ? '0.00' : format(free ? reps.at(-1) ?? 0 : last ? last.ms : 0);
    }
    $('practiceTime').dataset.phase = phase;
    $('practiceReps').replaceChildren(...(free ? reps.slice(-12).reverse() : []).map((ms) => Object.assign(document.createElement('li'), { textContent: format(ms) })));
    const latest = reps.slice(-5);
    $('practiceLast').textContent = free ? (reps.length ? `Average of ${latest.length}: ${format(latest.reduce((a, b) => a + b, 0) / latest.length)}` : '')
      : last && phase !== 'ready' && phase !== 'turning' ? `${title(last.practice, last.name)}, ${last.moves} moves` : '';
    $('practiceSkip').disabled = false;
    $('practiceSkip').hidden = free;
    $('practiceSkip').textContent = single() ? 'Start over' : 'Skip case';
  }

  function showResults() {
    const list = practiced(runs, set);
    $('practiceTable').hidden = list.length === 0;
    $('practiceMore').hidden = list.length <= 8;
    $('practiceMore').textContent = showAll ? 'Show fewer' : `Show all ${list.length}`;
    $('practiceDelete').hidden = !last;
    $('practiceRows').replaceChildren(...(showAll ? list : list.slice(0, 8)).map((c) => {
      const row = document.createElement('tr'), head = document.createElement('th'), name = document.createElement('button');
      name.className = 'case';
      name.title = 'Practice this case';
      name.append(picture(set, c.name), title(set, c.name));
      name.onclick = () => { choose(set, c.name); scrollTo(0, 0); };
      head.scope = 'row';
      head.append(name);
      row.append(head, ...[format(c.average), format(c.best), c.count].map((text) => Object.assign(document.createElement('td'), { textContent: text })));
      return row;
    }));
  }

  document.addEventListener('algorithms', ({ detail: changed }) => {
    if (!followed || !changed.has(`${followed.set} ${followed.name}`)) return;
    followed = null;
    show();
  });
  $('practiceOrder').value = localStorage.getItem(ORDER) ?? 'shuffle';
  if (!$('practiceOrder').value) $('practiceOrder').value = 'shuffle';
  $('practiceOrder').onchange = () => { localStorage.setItem(ORDER, $('practiceOrder').value); choose(set, 'all'); };
  $('showAlg').checked = localStorage.getItem(PEEK) === 'on';
  $('showAlg').onchange = () => {
    localStorage.setItem(PEEK, $('showAlg').checked ? 'on' : 'off');
    if ($('showAlg').checked) peeked = true;
    else if (drill.phase === 'solve' || drill.phase === 'setup') peeked = false;
    show();
  };
  $('practiceAll').onclick = () => choose(set, 'all');
  $('practiceCase').onclick = () => openPicker($('practicePicker').hidden);
  addEventListener('pointerdown', (e) => { if (!e.target.closest('#practicePicker, #practiceCase')) openPicker(false); });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('practicePicker').hidden) return;
    openPicker(false);
    $('practiceCase').focus();
  });
  addEventListener('hashchange', () => openPicker(false));
  for (const b of document.querySelectorAll('[data-practice]')) b.onclick = () => choose(b.dataset.practice, 'all');
  $('practiceSkip').onclick = () => { peeked = $('showAlg').checked; drill.load(); show(); };
  $('useSetup').checked = localStorage.getItem(SETUP) === 'on';
  $('useSetup').onchange = () => {
    localStorage.setItem(SETUP, $('useSetup').checked ? 'on' : 'off');
    choose(set, choice);
  };
  $('practiceDelete').onclick = () => { const run = last; last = null; if (!run.heard) reps.pop(); onDelete(run); show(); };
  $('practiceMore').onclick = () => { showAll = !showAll; showResults(); };
  document.addEventListener('practice', (e) => {
    if (e.detail.show && !$('showAlg').checked) $('showAlg').click(); // came here to see the algorithm
    choose(e.detail.set, e.detail.name);
    location.hash = '#practice';
  });

  return {
    /** `held` is how the cube was held just before the turn, if the gyro knows. Returns how many of the latest turns are dealt with here: all of them, or as many as the run just recorded. */
    turn(state, event, held) {
      const before = last;
      followTurn(state, event, held);
      show();
      return last !== before && last ? last.at.length : mine ? Infinity : 0;
    },
    /** Partway through the algorithm or setup on screen, so any case found in there is probably just a part of it. */
    midway() {
      if (!follower) return false;
      const { alg, done, setupDone } = follower;
      return (done >= 4 && done < alg.split(' ').length) || (setupDone >= 4 && setupDone < drill.current.setup.split(' ').length);
    },
    /** A run that was noticed in ordinary turning. */
    heard(run) { last = { ...run, peeked: false }; if (active()) show(); },
    snapshot(state) {
      if (state !== drill.state) follower?.clear(); // a turn got lost
      drill.snapshot(state, performance.now());
      show();
    },
    connected(yes) { connected = yes; if (!yes) { follower?.clear(); drill.snapshot(null); } show(); },
    update(newRuns, newSolves) {
      const first = !runs.length && !solves.length && (newRuns.length || newSolves.length);
      runs = newRuns; solves = newSolves;
      if (!active()) return;
      // The page can open before your times are in, and the order may depend on them.
      if (first && !single() && !reps.length && drill.phase !== 'turning') { choose(set, choice); return; }
      fillChoices(); showResults();
    },
    /** Starts the current case over from a solved cube. */
    reset(state) { follower?.clear(); drill.state = state; drill.load(drill.current); show(); },
    /** Called when the page opens. */
    open(state) {
      follower?.clear();
      drill.state = state;
      if (!picked) { const run = last; choose(set, choice); last = run; showResults(); show(); return; }
      drill.load(drill.current);
      fillChoices(); showResults(); show();
    },
  };
}
