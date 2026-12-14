// The lesson dashboard (admin.html): edit data/lessons.json lesson by lesson, Save through
// serve.mjs (POST /api/lessons) and Publish (POST /api/publish). Same Save / Publish / backup
// behaviour as the other MIP 662 dashboards.
import { $, esc } from './site.js';
import { validateSite } from './validate.js';
import { QTYPES } from './questions.js';

const BANNED = /\b(importantly|notably|interestingly|indeed|crucially|simply put|of course|moreover|furthermore|hence|consequently|nevertheless|remarkable|exciting|cutting-edge|transformative|groundbreaking|novel|unprecedented)\b/i;
const CHECK_HELP = [
  ['object', 'name, file, kind, enabled, absent', 'An object exists with this name and/or from this file (kind: molecule, distance, angle, dihedral, alignment). absent: true means it must NOT exist.'],
  ['objectCount', 'min, max', 'How many molecule objects are loaded.'],
  ['rep', 'rep, selection, shown, any, only', 'Every atom of the selection shows this rep (lines, sticks, spheres, surface, mesh, dots, cartoon, ribbon, labels, nonbonded, nb_spheres). shown: false means none show it, any: true means at least one, only: true means no other rep.'],
  ['repOnly', 'rep, selection', 'No atom outside the selection shows this rep.'],
  ['color', 'color, selection', 'Every atom of the selection has this PyMOL color (a name such as marine, or an index).'],
  ['chainColors', 'selection, minChains', 'Each chain is one color and the chains differ.'],
  ['ssColors', 'selection, helix, sheet, loop', 'C-alphas colored by secondary structure (defaults red, yellow, green).'],
  ['spectrum', 'by, palette, selection', 'Colors follow b (the B-factor or pLDDT) or residue order (by: count). palette checks the two ends.'],
  ['selection', 'name, selection, minAtoms, maxAtoms', 'A named selection exists. selection compares the atoms, not the text.'],
  ['setting', 'name, value, object', 'A PyMOL setting has this value (numbers compare to 4 decimals). No value: changed from the default.'],
  ['background', 'color', 'The background color.'],
  ['measure', 'kind, name, atoms, between, mode', 'A distance, angle or dihedral object. atoms: one selection per atom, in order. between: two selections the ends must fall in. mode: 2 for polar contacts.'],
  ['polar', 'min, between', 'A polar contact object (distance mode 2) with at least min dashes, all between the two selections if given.'],
  ['aligned', 'kind, mobileFile, targetFile, minRmsd, maxRmsd, via', 'align or super ran on these files (kind: align or super).'],
  ['did', 'name, via, with, times', 'Something the student did: a command name (show, color, load, orient...) or an event (click, runScript, colorByChain...). via: cmd (typed), menu (menus, buttons, wizard, clicks) or script. with: fields the event must have, such as {"topic": "show"}.'],
  ['label', 'selection, min, text', 'At least min shown labels on the selection, optionally containing text.'],
  ['file', 'name, ext, minLines', 'PyMOL wrote this file (png, pdb, a log).'],
  ['image', 'minWidth, dpi, ray, transparent, bg, via', 'png saved an image with these properties.'],
  ['seqView', 'on', 'The sequence viewer is on (or off with on: false).'],
  ['wizard', 'active, mode', 'The Measurement wizard is open (active: false means it was opened during the exercise and is closed again).'],
  ['cartoon', 'cartoonType, selection', 'The cartoon type (putty, tube, loop...) for every atom of the selection.'],
  ['cwd', 'dir', 'The working folder.']
];

let saved, draft, sel = { t: 'site' };
const clone = o => JSON.parse(JSON.stringify(o));
const J = o => JSON.stringify(o);

function styleWarnings(html) {
  const text = String(html).replace(/<pre[\s\S]*?<\/pre>/gi, '').replace(/<code>[\s\S]*?<\/code>/gi, '').replace(/<kbd>[\s\S]*?<\/kbd>/gi, '').replace(/<[^>]+>/g, '').replace(/&\w+;|&#\d+;/g, '');
  const out = [];
  if (/[—–]/.test(text)) out.push('Style: no em or en dashes. Use a comma, a period or brackets.');
  if (/;/.test(text)) out.push('Style: no semicolons in prose. Split it into two sentences.');
  const b = text.match(BANNED);
  if (b) out.push(`Style: "${b[0]}" is on the list of words to avoid.`);
  for (const tag of ['code', 'b', 'p', 'a', 'li', 'ul', 'ol', 'em', 'kbd']) {
    const open = (html.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length, close = (html.match(new RegExp(`</${tag}>`, 'g')) || []).length;
    if (open !== close) out.push(`There ${open === 1 ? 'is' : 'are'} ${open} &lt;${tag}&gt; and ${close} &lt;/${tag}&gt;. Every tag needs its closing tag.`);
  }
  return out;
}
const safe = v => String(v).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+=/gi, ' data-x=');

function current() {
  if (sel.t === 'lesson') return draft.lessons[sel.l];
  if (sel.t === 'ex') return draft.lessons[sel.l].exercises[sel.e];
  return draft;
}

function drawTree() {
  const sl = id => saved.lessons.find(l => l.id === id);
  const siteChanged = ['title', 'subtitle', 'intro', 'filesIntro', 'install'].some(k => draft[k] !== saved[k]) || J(draft.files) !== J(saved.files);
  let html = `<button type="button" data-t="site" aria-current="${sel.t === 'site'}"><span>Home page and files</span>${siteChanged ? '<span class="ch">changed</span>' : ''}</button>`;
  draft.lessons.forEach((l, li) => {
    const s = sl(l.id);
    const lch = !s || ['id', 'title', 'summary', 'intro'].some(k => l[k] !== s[k]);
    html += `<button type="button" class="lesson" data-t="lesson" data-l="${li}" aria-current="${sel.t === 'lesson' && sel.l === li}"><span>${li + 1}. ${esc(l.title)}</span>${lch ? '<span class="ch">changed</span>' : ''}</button>`;
    l.exercises.forEach((e, ei) => {
      const se = s?.exercises.find(x => x.id === e.id);
      html += `<button type="button" class="ex" data-t="ex" data-l="${li}" data-e="${ei}" aria-current="${sel.t === 'ex' && sel.l === li && sel.e === ei}"><span>${ei + 1}. ${esc(e.title)}</span>${!se || J(se) !== J(e) ? '<span class="ch">changed</span>' : ''}</button>`;
    });
  });
  html += '<button type="button" data-add-lesson class="lesson">+ Add a lesson</button>';
  $('tree').innerHTML = html;
}

function textField(key, label, obj, { html = false, note = '' } = {}) {
  const v = obj[key] ?? '';
  if (!html) return `<div class="field"><label for="f-${key}">${label}${note ? ` <small>${note}</small>` : ''}</label><input type="text" id="f-${key}" data-k="${key}" value="${esc(v)}"></div>`;
  return `<div class="field"><label for="f-${key}">${label}${note ? ` <small>${note}</small>` : ''}</label>
    <textarea class="html" id="f-${key}" data-k="${key}" data-html="1">${esc(v)}</textarea>
    <div class="warns" data-warn="${key}">${styleWarnings(v).map(w => `<span>${w}</span>`).join('')}</div>
    <div class="preview prose" data-prev="${key}">${safe(v)}</div></div>`;
}
function jsonField(key, label, value, note) {
  return `<div class="field"><label for="j-${key}">${label} <small>${note}</small></label><textarea class="json" id="j-${key}" data-json="${key}" spellcheck="false">${esc(JSON.stringify(value, null, 1))}</textarea><p class="err" data-jerr="${key}"></p></div>`;
}

function drawForm() {
  const o = current();
  let html = '';
  if (sel.t === 'site') {
    html = `<h2>Home page and files</h2>${textField('title', 'Site title', o)}${textField('subtitle', 'Line under the title', o)}
      ${textField('intro', 'Home page introduction', o, { html: true })}${textField('filesIntro', 'Above the files table', o, { html: true })}
      ${textField('install', 'Getting real PyMOL', o, { html: true })}
      ${jsonField('files', 'Files in the course folder', o.files, 'name, about (HTML) and size. The files themselves live in data/files/.')}`;
  } else if (sel.t === 'lesson') {
    html = `<h2>Lesson ${sel.l + 1}</h2>${textField('title', 'Title', o)}${textField('id', 'Id', o, { note: 'used in the web address and saved progress' })}
      ${textField('summary', 'Summary on the home page', o, { html: true })}${textField('intro', 'Read this first', o, { html: true })}
      <div class="acts"><button type="button" class="btn" data-act="add-ex">+ Add an exercise</button><button type="button" class="btn" data-act="up">Move up</button><button type="button" class="btn" data-act="down">Move down</button><button type="button" class="btn ghost" data-act="del-lesson">Delete this lesson</button></div>`;
  } else {
    const l = draft.lessons[sel.l];
    html = `<h2>Lesson ${sel.l + 1}, exercise ${sel.e + 1}</h2>
      <div class="acts"><a class="btn" target="_blank" href="lesson.html?l=${esc(l.id)}&e=${esc(o.id)}">Preview (saved version)</a><button type="button" class="btn" data-act="up">Move up</button><button type="button" class="btn" data-act="down">Move down</button><button type="button" class="btn ghost" data-act="del-ex">Delete this exercise</button></div>
      ${textField('title', 'Title', o)}${textField('id', 'Id', o, { note: 'used in the web address and saved progress' })}
      ${textField('prompt', 'The task', o, { html: true })}
      <div class="field"><span class="lab">Hints <small>shown one at a time</small></span>${(o.hints || []).map((h, i) => `<div class="hint-row"><textarea class="html" data-hint="${i}">${esc(h)}</textarea><button type="button" class="btn small ghost" data-del-hint="${i}">Remove</button></div>`).join('')}<div><button type="button" class="btn small" data-act="add-hint">+ Add a hint</button></div></div>
      ${textField('explain', 'Show the steps', o, { html: true, note: 'what students see when they press Show the steps' })}
      <div class="field"><span class="lab">Questions <small>answered in boxes beside the task</small></span>${(o.questions || []).map((q, i) => questionEditor(q, i)).join('')}<div><button type="button" class="btn small" data-act="add-q">+ Add a question</button></div></div>
      ${jsonField('setup', 'Setup', o.setup || {}, 'what PyMOL has before the student starts. load: course files to load, in order ("il15_design24.pdb as d24" names the object). run: PyMOL commands run quietly after loading, such as "hide everything" or "util.cbc".')}
      ${jsonField('checks', 'Checks', o.checks || [], 'what must be true for the exercise to count as done. Each needs a type and a "say" line for students.')}
      <details class="ref"><summary>Check types</summary><table>${CHECK_HELP.map(([t, f, d]) => `<tr><td class="mono">${t}</td><td class="mono">${f}</td><td>${d}</td></tr>`).join('')}</table></details>`;
  }
  $('form').innerHTML = html;
}

function questionEditor(q, i) {
  return `<div class="card q-edit" data-q="${i}">
    <label class="small">Question (HTML)<textarea class="html" data-qk="ask">${esc(q.ask)}</textarea></label>
    <div class="acts">
      <label class="small">Type <select data-qk="type">${QTYPES.map(t => `<option${t === q.type ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      ${q.type === 'choice' ? `<label class="small">Options, separated by | <input type="text" data-qk="options" value="${esc((q.options || []).join(' | '))}" size="40"></label>` : ''}
      <label class="small">Answer${q.type === 'text' ? ' (several allowed, separated by |)' : ''} <input type="text" data-qk="answer" value="${esc(Array.isArray(q.answer) ? q.answer.join(' | ') : q.answer)}"></label>
      ${q.type === 'number' ? `<label class="small">Allowed difference <input type="text" data-qk="tol" value="${esc(q.tol ?? 0)}" size="6"></label>` : ''}
    </div>
    <label class="small">Hint when wrong<input type="text" data-qk="hint" value="${esc(q.hint || '')}"></label>
    <div><button type="button" class="btn small ghost" data-del-q="${i}">Remove this question</button></div></div>`;
}

function changed() {
  const dirty = J(draft) !== J(saved);
  $('save').disabled = !dirty;
  $('discard').disabled = !dirty;
  const probs = validateSite(draft);
  $('problems').innerHTML = probs.length ? `<div class="problems"><b>Fix these before saving:</b><ul>${probs.slice(0, 12).map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : '';
  drawTree();
}

function status(text, kind = '') { const s = $('status'); s.textContent = text; s.className = 'status ' + kind; }

$('form').addEventListener('input', e => {
  const t = e.target, o = current();
  if (t.dataset.k) {
    o[t.dataset.k] = t.value;
    if (t.dataset.html) {
      $('form').querySelector(`[data-prev="${t.dataset.k}"]`).innerHTML = safe(t.value);
      $('form').querySelector(`[data-warn="${t.dataset.k}"]`).innerHTML = styleWarnings(t.value).map(w => `<span>${w}</span>`).join('');
    }
  } else if (t.dataset.hint !== undefined) {
    o.hints[+t.dataset.hint] = t.value;
  } else if (t.dataset.json) {
    const err = $('form').querySelector(`[data-jerr="${t.dataset.json}"]`);
    try { o[t.dataset.json] = JSON.parse(t.value); err.textContent = ''; } catch (x) { err.textContent = `Not valid JSON yet: ${x.message}`; return; }
  } else if (t.dataset.qk) {
    const qi = +t.closest('[data-q]').dataset.q, q = o.questions[qi], k = t.dataset.qk;
    if (k === 'options') q.options = t.value.split('|').map(s => s.trim()).filter(Boolean);
    else if (k === 'answer') q.answer = q.type === 'text' ? t.value.split('|').map(s => s.trim()).filter(Boolean) : q.type === 'number' ? Number(t.value) : t.value.trim();
    else if (k === 'tol') q.tol = Number(t.value) || 0;
    else if (k === 'type') { q.type = t.value; if (q.type === 'choice') { q.options ||= ['Yes', 'No']; q.answer = q.options[0]; } else if (q.type === 'number') { q.answer = Number(q.answer) || 0; delete q.options; } else { q.answer = [String(q.answer ?? '')].filter(Boolean); delete q.options; } drawForm(); }
    else q[k] = t.value;
  }
  changed();
});

$('form').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const o = current(), act = b.dataset.act;
  if (act === 'add-hint') { (o.hints ||= []).push('<p></p>'); }
  else if (b.dataset.delHint !== undefined) { o.hints.splice(+b.dataset.delHint, 1); }
  else if (act === 'add-q') { (o.questions ||= []).push({ ask: '<p>New question</p>', type: 'number', answer: 0, tol: 0, hint: '' }); }
  else if (b.dataset.delQ !== undefined) { o.questions.splice(+b.dataset.delQ, 1); if (!o.questions.length) delete o.questions; }
  else if (act === 'add-ex') {
    const n = o.exercises.length + 1;
    o.exercises.push({ id: `exercise-${n}`, title: 'New exercise', prompt: '<p></p>', hints: [], explain: '<p></p>', setup: { load: [] }, checks: [{ type: 'objectCount', min: 1, say: 'Load a structure' }] });
    sel = { t: 'ex', l: sel.l, e: n - 1 };
  } else if (act === 'add-lesson') { /* handled in tree */ }
  else if (act === 'del-lesson') { if (!confirm('Delete this whole lesson?')) return; draft.lessons.splice(sel.l, 1); sel = { t: 'site' }; }
  else if (act === 'del-ex') { if (!confirm('Delete this exercise?')) return; draft.lessons[sel.l].exercises.splice(sel.e, 1); sel = { t: 'lesson', l: sel.l }; }
  else if (act === 'up' || act === 'down') {
    const d = act === 'up' ? -1 : 1;
    const list = sel.t === 'lesson' ? draft.lessons : draft.lessons[sel.l].exercises;
    const i = sel.t === 'lesson' ? sel.l : sel.e, j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    if (sel.t === 'lesson') sel.l = j; else sel.e = j;
  } else return;
  drawForm();
  changed();
});

$('tree').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.addLesson !== undefined) {
    const n = draft.lessons.length + 1;
    draft.lessons.push({ id: `lesson-${n}`, title: 'New lesson', summary: '', intro: '<p></p>', exercises: [{ id: 'exercise-1', title: 'New exercise', prompt: '<p></p>', hints: [], explain: '<p></p>', setup: { load: [] }, checks: [{ type: 'objectCount', min: 1, say: 'Load a structure' }] }] });
    sel = { t: 'lesson', l: n - 1 };
  } else sel = { t: b.dataset.t, l: +b.dataset.l, e: +b.dataset.e };
  drawForm();
  changed();
});

$('save').onclick = async () => {
  const probs = validateSite(draft);
  if (probs.length) { status('Not saved: fix the problems listed above first.', 'err'); return; }
  status('Saving...');
  try {
    const r = await fetch('api/lessons', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) });
    const out = await r.json();
    if (!out.ok) throw new Error(out.message);
    saved = clone(draft);
    status(`Saved. The old file is in ${out.backup}.`, 'ok');
    changed();
  } catch (err) {
    status(`Not saved: ${err.message}. Saving only works when the site runs from serve.mjs (the dashboard app does this).`, 'err');
  }
};
$('discard').onclick = () => { if (confirm('Throw away every change since the last save?')) { draft = clone(saved); drawForm(); changed(); status('Changes thrown away.'); } };
$('publish').onclick = async () => {
  if (J(draft) !== J(saved) && !confirm('You have changes that are not saved. Publish the last saved version anyway?')) return;
  status('Publishing...');
  try {
    const out = await (await fetch('api/publish', { method: 'POST' })).json();
    status(out.message, out.ok ? 'ok' : 'err');
  } catch (err) { status(`Could not publish: ${err.message}`, 'err'); }
};
$('download').onclick = () => {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(draft, null, 1)], { type: 'application/json' })), download: 'lessons.json' });
  a.click();
};
$('upload').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const probs = validateSite(data);
    if (probs.length && !confirm(`This file has ${probs.length} problems. Load it anyway so you can fix them?`)) return;
    draft = data; sel = { t: 'site' }; drawForm(); changed(); status(`Loaded ${f.name}. Press Save to keep it.`);
  } catch (err) { status(`That file is not valid JSON: ${err.message}`, 'err'); }
};
window.addEventListener('beforeunload', e => { if (J(draft) !== J(saved)) { e.preventDefault(); e.returnValue = ''; } });

const r = await fetch('data/lessons.json', { cache: 'no-store' });
saved = await r.json();
draft = clone(saved);
// Deep link from the master dashboard: admin.html?l=<lesson id>&e=<exercise id>. Ids are used
// so a link keeps working if lessons are reordered. An index still works, and anything that
// matches nothing is ignored, so a stale link just opens the home page as before.
function selectFromUrl() {
  const q = new URLSearchParams(location.search);
  const wantL = q.get('l');
  if (wantL === null || !draft || !draft.lessons) return;
  const pick = (arr, want) => {
    let i = arr.findIndex(x => x && x.id === want);
    if (i < 0 && /^\d+$/.test(want)) i = Number(want);
    return i >= 0 && i < arr.length ? i : -1;
  };
  const li = pick(draft.lessons, wantL);
  if (li < 0) return;
  sel = { t: 'lesson', l: li };
  const wantE = q.get('e');
  if (wantE === null) return;
  const ei = pick(draft.lessons[li].exercises || [], wantE);
  if (ei >= 0) sel = { t: 'ex', l: li, e: ei };
}
selectFromUrl();
drawForm();
changed();
