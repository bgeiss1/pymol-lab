// One lesson page: the task on the left, a fresh practice PyMOL on the right, and live checks
// that tick off as the student does each step.
import { $, esc, loadLessons, header, progress, exId } from './site.js';
import { isRight } from './questions.js';
import { Session, checkState } from './pymol/session.js';
import { setPyMOLData } from './pymol/colors.js';
import { PyMOLWindow } from './pymol/gui.js';

const site = await loadLessons();
const params = new URLSearchParams(location.search);
const lesson = site.lessons.find(l => l.id === params.get('l')) || site.lessons[0];
const li = site.lessons.indexOf(lesson);
header(site, lesson.id);
document.title = `${lesson.title} · ${site.title}`;
$('lesson-num').textContent = `Lesson ${li + 1} of ${site.lessons.length}`;
$('lesson-title').textContent = lesson.title;
$('lesson-intro').innerHTML = lesson.intro;
if (!progress.get(`${lesson.id}/_read`).done) $('reading').open = true;
$('reading').addEventListener('toggle', () => progress.set(`${lesson.id}/_read`, { done: true }));

let exIndex = Math.max(0, lesson.exercises.findIndex(e => e.id === params.get('e')));
let session = null, win = null, ex = null, hintsShown = 0, recorded = false, missed = false;
let acts = 0, helped = false, allChecks = false;

// A different word each time, so being right doesn't always read the same.
const PRAISE = ['Correct!', 'Got it!', 'Nailed it!', 'Exactly!', "That's it!", 'Spot on!', 'Well done!', 'Yes!'];
let praiseLeft = [], praiseLast = '';
function praise() {
  if (!praiseLeft.length) {
    praiseLeft = [...PRAISE];
    for (let i = praiseLeft.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [praiseLeft[i], praiseLeft[j]] = [praiseLeft[j], praiseLeft[i]];
    }
    // don't start a new round with the word the last one ended on
    if (praiseLeft.at(-1) === praiseLast) [praiseLeft[0], praiseLeft[praiseLeft.length - 1]] = [praiseLeft.at(-1), praiseLeft[0]];
  }
  return (praiseLast = praiseLeft.pop());
}

// Hint and Show the steps stay out of the way until the student has had a go.
// On an exercise with questions that means one wrong answer. On one with nothing to
// answer it means TRIES commands or menu actions with the checks still not all ticked,
// so a student who gets it right first time is never offered help they did not need.
// Once help is out it stays out for the rest of the exercise.
const TRIES = 3;
function showHelp() {
  if (!helped) helped = ex.questions?.length ? missed : acts >= TRIES && !allChecks;
  const early = !helped;
  $('hint-btn').hidden = early || !ex.hints?.length;
  $('sol-btn').hidden = early || !ex.explain;
}

const getJSON = async f => { const r = await fetch(f, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${f} did not load`); return r.json(); };
// PyMOL's own colors, settings and menus, and what real PyMOL worked out for the course files
const [pymolJSON, derived, aligns] = await Promise.all(['data/pymol/pymol.json', 'data/pymol/derived.json', 'data/pymol/aligns.json'].map(getJSON));
setPyMOLData(pymolJSON);

// Files stay in memory while the page is open, so moving between exercises is quick.
const fileCache = new Map();
const cachedFetch = name => {
  if (!fileCache.has(name)) fileCache.set(name, fetch(`data/files/${encodeURIComponent(name)}`).then(r => { if (!r.ok) throw new Error(`Could not read ${name}.`); return r.text(); }));
  return fileCache.get(name);
};

function tabs() {
  $('ex-tabs').innerHTML = lesson.exercises.map((e, i) => {
    const d = progress.get(exId(lesson, e)).done;
    return `<a href="?l=${esc(lesson.id)}&e=${esc(e.id)}" role="tab" aria-selected="${i === exIndex}" class="${d ? 'done' : ''}" data-i="${i}"><span class="n">${d ? '✓' : i + 1}</span>${esc(e.title)}</a>`;
  }).join('');
  $('ex-tabs').querySelectorAll('a').forEach(a => a.onclick = ev => { ev.preventDefault(); show(+a.dataset.i); });
}

// setup: { load: ["3evg.pdb", "il15_design24.pdb as d24"], run: ["hide everything", ...] }
// Loads print their usual lines, as if the student had typed them. The setup commands run quietly.
async function applySetup(s, setup = {}) {
  for (const f of setup.load || []) {
    const [file, name] = String(f).split(/\s+as\s+/);
    await s.run(`load ${file}${name ? `, ${name}` : ''}`, 'script');
  }
  const before = s.out.length;
  for (const c of setup.run || []) await s.run(c, 'script');
  // hide only the report lines the setup commands printed, never anything typed meanwhile
  if (setup.run?.length) s.out = [...s.out.slice(0, before), ...s.out.slice(before).filter(o => !/^ (Executive|Selector|Setting|Spectrum|util)/.test(o.text))];
  s.events.length = 0; // checks only count what the student does from here
  s.emit('output'); s.emit('objects'); s.emit('look');
}

async function show(i) {
  exIndex = i;
  ex = lesson.exercises[i];
  history.replaceState(null, '', `?l=${lesson.id}&e=${ex.id}`);
  tabs();
  hintsShown = 0;
  missed = false;
  acts = 0;
  helped = false;
  allChecks = false;
  recorded = !!progress.get(exId(lesson, ex)).done;
  $('ex-kind').textContent = `Exercise ${i + 1} of ${lesson.exercises.length}`;
  $('ex-title').textContent = ex.title;
  $('ex-prompt').innerHTML = ex.prompt;
  $('hints').innerHTML = '';
  $('hint-btn').disabled = !ex.hints?.length;
  $('solution').hidden = true;
  $('solution').innerHTML = ex.explain || '';
  showHelp();
  drawQuestions();
  await startSession();
}

async function startSession() {
  win?.destroy();
  session = new Session({ fetchFile: cachedFetch, derived, files: site.files.map(f => f.name), aligns });
  win = new PyMOLWindow($('desk'), session);
  window.pymol = { session, win }; // handy in the browser console
  session.on((what) => {
    if (what === 'ran') acts++; // every command typed or menu item picked, setup aside
    if (what === 'ran' || ['event', 'objects', 'look', 'settings', 'wizard', 'files'].includes(what)) scheduleCheck();
  });
  if (ex.setup?.load?.length) {
    $('status').hidden = false;
    $('status').textContent = 'Loading the structures into PyMOL...';
  }
  try {
    await applySetup(session, ex.setup);
  } catch (e) {
    $('status').hidden = false;
    $('status').textContent = `Could not set up this exercise: ${e.message}`;
    return;
  }
  acts = 0; // the setup ran its own commands, they are not the student's
  $('status').hidden = true;
  runChecks();
}

let pending = false;
function scheduleCheck() {
  if (pending) return;
  pending = true;
  setTimeout(() => { pending = false; runChecks(); }, 150);
}

const answers = () => progress.get(exId(lesson, ex)).answers || {};

function runChecks() {
  if (!ex || !session) return;
  const res = checkState(session, ex.checks || []);
  $('checks').innerHTML = res.map(r => `<li class="${r.ok ? 'ok' : 'no'}"><span class="mark" aria-hidden="true">${r.ok ? '✓' : '○'}</span><span>${r.say}<span class="sr-only">${r.ok ? ' (done)' : ' (not yet)'}</span></span></li>`).join('');
  const qs = ex.questions || [];
  const a = answers();
  const allQ = qs.every((q, k) => isRight(q, a[k]));
  const allC = res.every(r => r.ok);
  allChecks = allC;
  showHelp();
  if (allC && allQ && !recorded) {
    recorded = true;
    progress.set(exId(lesson, ex), { done: true });
    tabs();
    header(site, lesson.id);
  }
  const done = recorded;
  // Finishing speaks for itself: every check ticks, the tab gets a ✓ and Next appears.
  // The only thing worth saying is that this one was already done on an earlier visit.
  const earlier = done && !(allC && allQ);
  $('done-msg').hidden = !earlier;
  $('done-msg').textContent = earlier ? 'You finished this exercise earlier.' : '';
  const next = lesson.exercises[exIndex + 1], nextLesson = site.lessons[li + 1];
  const link = $('next-ex');
  link.hidden = !done;
  if (next) { link.textContent = `Next: ${next.title} ▸`; link.href = `?l=${lesson.id}&e=${next.id}`; link.onclick = ev => { ev.preventDefault(); show(exIndex + 1); }; }
  else if (nextLesson) { link.textContent = `Next lesson: ${nextLesson.title} ▸`; link.href = `lesson.html?l=${nextLesson.id}`; link.onclick = null; }
  else { link.textContent = 'Back to all lessons'; link.href = 'index.html'; link.onclick = null; }
}

function drawQuestions() {
  const qs = ex.questions || [];
  const box = $('questions');
  box.hidden = !qs.length;
  if (!qs.length) { box.innerHTML = ''; return; }
  const a = answers();
  box.innerHTML = '<p class="label">Answer these</p>' + qs.map((q, k) => {
    const id = `q${k}`;
    let input;
    if (q.type === 'choice') input = `<div class="q-opts" role="radiogroup">${q.options.map(o => `<label class="q-opt"><input type="radio" name="${id}" value="${esc(o)}"${a[k] === o ? ' checked' : ''}> ${esc(o)}</label>`).join('')}</div>`;
    else input = `<input class="q-input" id="${id}" type="text" inputmode="${q.type === 'number' ? 'decimal' : 'text'}" value="${esc(a[k] ?? '')}" autocomplete="off" spellcheck="false">`;
    return `<div class="q" data-k="${k}"><label class="q-ask" for="${id}">${q.ask}</label>${input}<p class="q-res" aria-live="polite"></p></div>`;
  }).join('');
  const judge = (k, val, show) => {
    const q = qs[k];
    const cur = answers();
    cur[k] = val;
    progress.set(exId(lesson, ex), { answers: cur });
    const res = box.querySelector(`.q[data-k="${k}"] .q-res`);
    if (!show || val === '' || val === undefined) { res.className = 'q-res'; res.innerHTML = ''; }
    else if (isRight(q, val)) { res.className = 'q-res ok'; res.textContent = praise(); }
    else {
      res.className = 'q-res no';
      res.innerHTML = `Not yet.${q.hint ? `<small>${q.hint}</small>` : ''}`;
      if (!missed) { missed = true; showHelp(); }
    }
    runChecks();
  };
  box.querySelectorAll('.q').forEach(div => {
    const k = +div.dataset.k;
    div.querySelectorAll('input[type=radio]').forEach(r => r.onchange = () => judge(k, r.value, true));
    const t = div.querySelector('.q-input');
    if (t) { t.onchange = () => judge(k, t.value.trim(), true); t.onkeydown = e => { if (e.key === 'Enter') judge(k, t.value.trim(), true); }; }
    if (a[k] !== undefined && a[k] !== '') judge(k, a[k], true);
  });
}

$('hint-btn').onclick = () => {
  if (!ex?.hints?.length) return;
  if (hintsShown < ex.hints.length) $('hints').insertAdjacentHTML('beforeend', `<li>${ex.hints[hintsShown++]}</li>`);
  $('hint-btn').disabled = hintsShown >= ex.hints.length;
};
$('sol-btn').onclick = () => { $('solution').hidden = !$('solution').hidden; };
// A real start over: the PyMOL session, the answers typed, the hints already read and the
// steps if they were open. Rebuilding the session alone left the answers sitting there marked
// right, so the exercise could not be done again.
$('restart').onclick = () => {
  if (!confirm('Start this exercise again? This clears what you did in PyMOL and any answers you have typed.')) return;
  progress.set(exId(lesson, ex), { answers: {} });
  show(exIndex);
};

await show(exIndex);
