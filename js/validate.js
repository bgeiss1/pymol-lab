// Checks the shape of data/lessons.json. Used by the dashboard before saving, by serve.mjs
// before writing the file, and by the tests, so a broken lessons file never reaches students.
import { checkQuestion } from './questions.js';
import { CHECK_TYPES } from './pymol/session.js';
import { parseSelection } from './pymol/select.js';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const SEL_KEYS = ['selection'];

export function validateSite(site) {
  const out = [];
  if (!site || typeof site !== 'object' || Array.isArray(site)) return ['The file is not a JSON object.'];
  for (const k of ['title', 'subtitle', 'intro', 'filesIntro', 'install']) if (typeof site[k] !== 'string') out.push(`Site: "${k}" must be text.`);
  const names = new Set();
  if (!Array.isArray(site.files)) out.push('Site: "files" must be a list.');
  else site.files.forEach((f, i) => {
    if (!f || typeof f.name !== 'string' || !/^[\w.-]+$/.test(f.name)) out.push(`File ${i + 1}: the name must be a plain file name like 3evg.pdb.`);
    else names.add(f.name);
    if (typeof f?.about !== 'string') out.push(`File ${f?.name || i + 1}: "about" must be text.`);
  });
  if (!Array.isArray(site.lessons) || !site.lessons.length) return [...out, 'Site: "lessons" must be a list with at least one lesson.'];
  const lessonIds = new Set();
  site.lessons.forEach((l, li) => {
    const where = `Lesson ${li + 1}${l && l.title ? ` (${l.title})` : ''}`;
    if (!l || typeof l !== 'object') { out.push(`${where}: not an object.`); return; }
    if (!ID.test(l.id || '')) out.push(`${where}: the id must be lower case letters, numbers and dashes.`);
    else if (lessonIds.has(l.id)) out.push(`${where}: the id "${l.id}" is used twice.`);
    lessonIds.add(l.id);
    for (const k of ['title', 'summary', 'intro']) if (typeof l[k] !== 'string') out.push(`${where}: "${k}" must be text.`);
    if (!Array.isArray(l.exercises) || !l.exercises.length) { out.push(`${where}: "exercises" must be a list with at least one exercise.`); return; }
    const exIds = new Set();
    l.exercises.forEach((e, ei) => {
      const w = `${where}, exercise ${ei + 1}${e && e.title ? ` (${e.title})` : ''}`;
      if (!e || typeof e !== 'object') { out.push(`${w}: not an object.`); return; }
      if (!ID.test(e.id || '')) out.push(`${w}: the id must be lower case letters, numbers and dashes.`);
      else if (exIds.has(e.id)) out.push(`${w}: the id "${e.id}" is used twice in this lesson.`);
      exIds.add(e.id);
      for (const k of ['title', 'prompt', 'explain']) if (typeof e[k] !== 'string') out.push(`${w}: "${k}" must be text.`);
      if (!Array.isArray(e.hints) || e.hints.some(h => typeof h !== 'string')) out.push(`${w}: "hints" must be a list of text.`);
      const setup = e.setup || {};
      if (typeof setup !== 'object' || Array.isArray(setup)) out.push(`${w}: "setup" must be an object.`);
      else {
        if (setup.load !== undefined && !Array.isArray(setup.load)) out.push(`${w}: setup "load" must be a list of file names.`);
        for (const f of setup.load || []) { const file = String(f).split(/\s+as\s+/)[0]; if (!names.has(file)) out.push(`${w}: setup loads "${file}", which is not in the files list.`); }
        if (setup.run !== undefined && (!Array.isArray(setup.run) || setup.run.some(c => typeof c !== 'string'))) out.push(`${w}: setup "run" must be a list of PyMOL commands.`);
      }
      if (!Array.isArray(e.checks) || !e.checks.length) out.push(`${w}: "checks" must be a list with at least one check, or nothing would mark the exercise done.`);
      else e.checks.forEach((c, ci) => {
        if (!CHECK_TYPES.includes(c?.type)) out.push(`${w}, check ${ci + 1}: the type must be one of ${CHECK_TYPES.join(', ')}.`);
        if (typeof c?.say !== 'string' || !c.say.trim()) out.push(`${w}, check ${ci + 1}: "say" must tell the student what to do.`);
        for (const k of SEL_KEYS) if (typeof c?.[k] === 'string' && c[k].trim()) { try { parseSelection(c[k]); } catch (err) { out.push(`${w}, check ${ci + 1}: "${c[k]}" is not a valid selection (${err.message}).`); } }
        for (const a of [...(c?.atoms || []), ...(c?.between || [])]) { try { parseSelection(a); } catch (err) { out.push(`${w}, check ${ci + 1}: "${a}" is not a valid selection (${err.message}).`); } }
      });
      if (e.questions !== undefined) {
        if (!Array.isArray(e.questions)) out.push(`${w}: "questions" must be a list.`);
        else e.questions.forEach((q, qi) => out.push(...checkQuestion(q, `${w}, question ${qi + 1}`)));
      }
    });
  });
  return out;
}
