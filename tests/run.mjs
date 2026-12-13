// Tests for PyMOL Lab. Run with: npm test
// (On a Mac without npm: ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code" tests/run.mjs)
//
// 1. data/lessons.json has the right shape and its prose follows the style rules.
// 2. The practice PyMOL against real PyMOL (tests/reference.json and data/pymol/aligns.json,
//    both written by tools/make_reference.py with open-source PyMOL): selection counts,
//    measurements, polar contacts, align and super.
// 3. Every PyMOL menu item runs, and the output lines read like PyMOL's.
// 4. Every exercise: the checks fail at the start, pass after the steps in tests/solutions.mjs,
//    and every answer matches what the practice PyMOL (and real PyMOL) gives.
// 5. The local server and the Pages build.
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { validateSite } from '../js/validate.js';
import { saveLessons, handler } from '../serve.mjs';
import { isRight } from '../js/questions.js';
import { setPyMOLData } from '../js/pymol/colors.js';
import { Session, checkState, CHECK_TYPES } from '../js/pymol/session.js';
import { parseLine } from '../js/pymol/parse.js';
import { SOLUTIONS } from './solutions.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (cond, what) => { if (cond) pass++; else { fail++; console.error('FAIL ' + what); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const file = n => join(root, 'data/files', n);
const J = p => JSON.parse(readFileSync(join(root, p), 'utf8'));

const P = J('data/pymol/pymol.json'), derived = J('data/pymol/derived.json'), aligns = J('data/pymol/aligns.json'), REF = J('tests/reference.json');
setPyMOLData(P);
const site = J('data/lessons.json');
const courseFiles = site.files.map(f => f.name);
const newSession = () => new Session({ fetchFile: async n => readFileSync(file(n), 'utf8'), derived, files: courseFiles, aligns });
const outText = s => s.out.map(o => o.text).join('\n');

// ---------------------------------------------------------------- 1. lessons.json
const problems = validateSite(site);
ok(problems.length === 0, 'lessons.json is valid' + (problems.length ? ': ' + problems.slice(0, 5).join(' | ') : ''));
for (const f of site.files) ok(existsSync(file(f.name)), `data file ${f.name} exists`);
for (const l of site.lessons) for (const e of l.exercises) ok(e.hints.length > 0, `${l.id}/${e.id} has at least one hint`);
const dup = structuredClone(site); dup.lessons[1].id = dup.lessons[0].id;
ok(validateSite(dup).some(m => m.includes('used twice')), 'validation catches a repeated lesson id');
const badcheck = structuredClone(site); badcheck.lessons[0].exercises[0].checks[0].type = 'magic';
ok(validateSite(badcheck).some(m => m.includes('type must be one of')), 'validation catches an unknown check type');
const badsel = structuredClone(site); badsel.lessons[2].exercises[1].checks[0].selection = 'resi 61 and';
ok(validateSite(badsel).some(m => m.includes('not a valid selection')), 'validation catches a broken selection');
const badload = structuredClone(site); badload.lessons[0].exercises[0].setup.load = ['1ubq.pdb'];
ok(validateSite(badload).some(m => m.includes('not in the files list')), 'validation catches a setup file that does not exist');
const badq = structuredClone(site); const qex = badq.lessons.flatMap(l => l.exercises).find(e => e.questions?.some(q => q.type === 'choice'));
qex.questions.find(q => q.type === 'choice').answer = 'not an option';
ok(validateSite(badq).some(m => m.includes('answer must be one of them')), 'validation catches a choice answer that is not an option');

// Brian's style rules for prose, and American spelling.
const BANNED = /\b(importantly|notably|interestingly|indeed|crucially|simply put|of course|moreover|furthermore|hence|consequently|nevertheless|remarkable|exciting|cutting-edge|transformative|groundbreaking|novel|unprecedented)\b/i;
const BRITISH = /\b(colour\w*|centre\w*|behaviour\w*|analys(e|ed|ing)|visualis\w*|optimis\w*|recognis\w*|organis\w*)\b/i;
const prose = html => String(html).replace(/<pre[\s\S]*?<\/pre>/gi, '').replace(/<code>[\s\S]*?<\/code>/gi, '').replace(/<kbd>[\s\S]*?<\/kbd>/gi, '').replace(/<[^>]+>/g, '').replace(/&\w+;|&#\d+;/g, '');
const texts = [['site.intro', site.intro], ['site.filesIntro', site.filesIntro], ['site.install', site.install], ...site.files.map(f => [f.name, f.about])];
for (const l of site.lessons) {
  texts.push([`${l.id}.intro`, l.intro], [`${l.id}.summary`, l.summary], [`${l.id}.title`, l.title]);
  for (const e of l.exercises) {
    texts.push([`${l.id}/${e.id}.prompt`, e.prompt], [`${l.id}/${e.id}.explain`, e.explain], ...e.hints.map((h, i) => [`${l.id}/${e.id}.hint${i}`, h]), ...e.checks.map((c, i) => [`${l.id}/${e.id}.check${i}`, c.say]));
    for (const q of e.questions || []) texts.push([`${l.id}/${e.id}.q`, q.ask], [`${l.id}/${e.id}.qhint`, q.hint || ''], ...(q.options || []).map(o => [`${l.id}/${e.id}.opt`, o]));
  }
}
for (const [k, v] of texts) {
  const p = prose(v);
  ok(!/[—–]/.test(p), `${k}: no em or en dashes`);
  ok(!/;/.test(p), `${k}: no semicolons`);
  ok(!BANNED.test(p), `${k}: no banned words (${(p.match(BANNED) || [])[0]})`);
  ok(!BRITISH.test(p), `${k}: American spelling (${(p.match(BRITISH) || [])[0]})`);
}
for (const l of site.lessons) for (const e of l.exercises) for (const q of e.questions || []) ok(isRight(q, q.type === 'text' ? q.answer[0] : String(q.answer)), `${l.id}/${e.id}: the stored answer counts as right`);

// ---------------------------------------------------------------- 2. against real PyMOL
const s = newSession();
await s.run('load 3evg.pdb, t'); await s.run('load il15_design24.pdb, d');
for (const [q, want] of Object.entries(REF.counts)) {
  let got; try { got = s.select(q).count; } catch (e) { got = 'error ' + e.message; }
  ok(got === want, `selection "${q}": ${got}, real PyMOL ${want}`);
}
const one = (r, n) => `t and resi ${r} and name ${n}`;
const meas = {
  'distance K181NZ-E217OE2': ['get_distance', [one(181, 'NZ'), one(217, 'OE2')]], 'distance K181NZ-E217OE1': ['get_distance', [one(181, 'NZ'), one(217, 'OE1')]],
  'distance K61NZ-D146OD1': ['get_distance', [one(61, 'NZ'), one(146, 'OD1')]], 'angle 146': ['get_angle', [one(146, 'N'), one(146, 'CA'), one(146, 'C')]],
  'phi 146': ['get_dihedral', [one(145, 'C'), one(146, 'N'), one(146, 'CA'), one(146, 'C')]], 'psi 146': ['get_dihedral', [one(146, 'N'), one(146, 'CA'), one(146, 'C'), one(147, 'N')]]
};
for (const [k, [cmd, atoms]] of Object.entries(meas)) {
  s.out.length = 0;
  await s.run(`${cmd} ${atoms.join(', ')}`);
  const m = /:\s+(-?[\d.]+) (Angstroms|degrees)/.exec(outText(s));
  ok(m && near(Number(m[1]), REF.measure[k], 0.0006), `${k}: ${m?.[1]}, real PyMOL ${REF.measure[k].toFixed(3)}`);
}
for (const [name, a, b] of [['all3evg', 't', 't'], ['hb61', 't and resi 61', 't'], ['hb146', 't and resi 146', 't'], ['hb181', 't and resi 181', 't'], ['hb217', 't and resi 217', 't'], ['ifc', 'd and chain A', 'd and chain B']]) {
  await s.run(`distance ${name}, ${a}, ${b}, mode=2`);
  ok(s.objects.get(name)?.items.length === REF.polar[name], `polar contacts ${name}: ${s.objects.get(name)?.items.length}, real PyMOL ${REF.polar[name]}`);
}
let alignBad = 0;
for (const a of aligns) {
  const t = newSession();
  await t.run(`load ${a.targetFile}`, 'script'); await t.run(`load ${a.mobileFile}`, 'script');
  t.out.length = 0;
  await t.run(`${a.kind} ${a.mobileSel}, ${a.targetSel}`);
  const ev = t.events.filter(e => e.name === a.kind).at(-1);
  const line = outText(t).includes(a.lines.at(-1)) && a.lines.at(-1).includes(`(${a.n} to ${a.n} atoms)`);
  // after the move, the RMSD over the recorded pairs is the RMSD PyMOL reported
  const ex = txt => txt.split(',').filter(Boolean).flatMap(p => { const [x, y] = p.split('-').map(Number); return y === undefined ? [x] : Array.from({ length: y - x + 1 }, (_, k) => x + k); });
  const pm = ex(a.pairsMobile), pt = ex(a.pairsTarget);
  const M = t.objects.get(a.mobileFile.replace('.pdb', '')).mol.coords, T = t.objects.get(a.targetFile.replace('.pdb', '')).mol.coords;
  let ss = 0; pm.forEach((x, k) => { for (let d = 0; d < 3; d++) ss += (M[3 * x + d] - T[3 * pt[k] + d]) ** 2; });
  const fit = Math.sqrt(ss / pm.length);
  if (!(ev?.recorded && line && near(fit, a.rmsd, 0.002))) { alignBad++; console.error('FAIL', a.kind, a.mobileSel, '->', a.targetSel, ev?.recorded, line, fit, a.rmsd); }
}
ok(alignBad === 0, `all ${aligns.length} recorded align and super results reproduce real PyMOL's RMSD and move the structure to match`);
s.out.length = 0;
await s.run('load il15_design24_af2.pdb, af');
await s.run('spectrum b, red_white_blue, af');
ok(outText(s).includes(` Spectrum: range (${REF.af2_b_range[0].toFixed(5).padStart(8)} to ${REF.af2_b_range[1].toFixed(5).padStart(8)}).`), 'spectrum prints the same range line as real PyMOL');

// ---------------------------------------------------------------- 3. menus and output
const leaves = [];
const walk = (m, path) => { for (const it of m) { if (it[0] === 0 || it[0] === 2) continue; if (Array.isArray(it[2])) walk(it[2], path + ' > ' + String(it[1]).replace(/\\\d{3}/g, '')); else leaves.push([path + ' > ' + String(it[1]).replace(/\\\d{3}/g, ''), it[2]]); } };
for (const [k, v] of Object.entries(P.panelMenus)) walk(v, k);
const BAD = /Error|not defined|SyntaxError/;
const menuFails = [];
for (const [path, cmd0] of leaves) {
  if (cmd0 === '<python>') continue;
  const t = newSession();
  await t.run('load il15_design24.pdb', 'script'); await t.run('load il15_design24_af2.pdb', 'script'); await t.run('load 3evg.pdb', 'script');
  await t.run('select sele, il15_design24_af2 and chain B', 'script');
  await t.run('distance d1, il15_design24 and chain B and resi 5 and name CA, il15_design24 and chain A and resi 60 and name CA', 'script');
  t.out.length = 0;
  const self = path.includes('|sele') ? 'sele' : 'il15_design24';
  const cmd = cmd0.replaceAll('ZZOBJ', path.includes('|sele') ? '3evg' : 'il15_design24').replaceAll('ZZSEL', 'sele').replaceAll('ZZOTHER', path.includes('|sele') ? 'il15_design24' : 'il15_design24_af2').replaceAll('ZZDIST', 'd1').replaceAll('ZZALL', 'all');
  await t.run(cmd, 'menu');
  const bad = t.out.filter(o => o.kind === 'err' || BAD.test(o.text));
  if (bad.length) menuFails.push(`${path} (${self}): ${bad[0].text}`);
}
ok(menuFails.length === 0, `all ${leaves.length} object panel menu items run without an error` + (menuFails.length ? `, but ${menuFails.length} fail, first: ${menuFails[0]}` : ''));
const mainLeaves = [];
const walkMain = (m, path) => { for (const it of m) { if (it[0] === 'menu') walkMain(it[2], [...path, it[1]]); else if (it[0] === 'radio') mainLeaves.push([path, `set ${it[2]}, ${it[3]}`]); else if (it[0] === 'check') mainLeaves.push([path, `set ${it[2]}, ${it[3] ?? 1}`]); } };
walkMain(P.mainMenu, []);
const settingFails = [];
for (const [path, cmd] of mainLeaves) { const t = newSession(); await t.run(cmd, 'menu'); if (t.out.some(o => o.kind === 'err')) settingFails.push(`${path.join(' > ')}: ${cmd}`); }
ok(settingFails.length === 0, `all ${mainLeaves.length} check and radio items in the menu bar set a real setting` + (settingFails.length ? `, first failure ${settingFails[0]}` : ''));

// output lines copied from real PyMOL 3
const o = newSession();
const said = async (cmd, want) => { o.out.length = 0; await o.run(cmd); const got = outText(o); ok(got.includes(want), `"${cmd}" prints ${JSON.stringify(want)} (got ${JSON.stringify(got.slice(0, 200))})`); };
await said('load 3evg.pdb', ' CmdLoad: "3evg.pdb" loaded as "3evg".');
await said('count_atoms resi 50', ' count_atoms: 7 atoms');
await said('select myres, resi 50-60', ' Selector: selection "myres" defined with');
await said('select bad, resi 50 and', ' Error: Malformed selection.');
await said('select x2, protein', ' Selector-Error: Invalid selection name "protein".');
await said('color blah, myres', ' Error: Unknown color.');
await said('color red, myres', ' Executive: Colored');
await said('set transparency, 0.5', ' Setting: transparency set to 0.50000.');
await said('set bg_rgb, 0', ' Setting: bg_rgb set to white.');
await said('get transparency', ' get: transparency = 0.50000');
await said('set foo, 1', "Error: unknown Setting: 'foo'.");
await said('foo', "NameError: name 'foo' is not defined");
await said('showw sticks', 'SyntaxError: invalid syntax');
await said('@nonexist.pml', "FileNotFoundError: [Errno 2] No such file or directory: 'nonexist.pml'");
await said('fetch 1ubq', " Error-fetch: unable to load '1ubq'.");
await said('select x, resi 50', " Warning: 'x' is a reserved keyword, appending underscore");
await said('iterate resi 50 and name CA, print(resn, resi, b)', 'THR 50 36.43000030517578');
await said('distance d1, resi 61 and name NZ, resi 146 and name OD1', ' Executive: object "d1" created.');
await said('remove resi 264', ' Remove: eliminated');
await said('pwd', '/Users/student/MIP662/pymol');
await said('help show', 'USAGE');
// every "help X" the lessons tell students to type prints the real help page (help as reads cmd.show_as)
for (const t of new Set([...JSON.stringify(site).matchAll(/help (\w+)/g)].map(m => m[1]).filter(t => P.help[t] || t === 'as'))) await said('help ' + t, 'USAGE');
await said('help as', 'cmd.show_as');
const pl = parseLine(`cmd.label('''(name CA+C1*+C1' and (byres(sele)))''','''"%s-%s"%(resn,resi)''')`);
ok(pl[0].args.length === 2 && pl[0].args[1] === '"%s-%s"%(resn,resi)', 'triple quoted Python strings from the menus parse');

// ---------------------------------------------------------------- 4. every exercise, start to finish
const lessonEx = site.lessons.flatMap(l => l.exercises.map(e => [`${l.id}/${e.id}`, e]));
ok(lessonEx.every(([k]) => SOLUTIONS[k]), 'every exercise has a worked solution in tests/solutions.mjs');
// the menu path a solution names must exist and run the command the solution says
function panelCmd(row, letter, path) {
  const key = { A: 'action', S: 'show', H: 'hide', L: 'labels', C: 'color' }[letter];
  const kind = row === 'tetrad' || row === 'sele' ? 'sele' : 'obj';
  const k = kind === 'sele' ? { action: 'sele_action|sele', show: 'mol_show|sele', hide: 'mol_hide|sele', labels: 'mol_labels|sele', color: 'mol_color|sele' }[key] : { action: 'mol_action|obj', show: 'mol_show|obj', hide: 'mol_hide|obj', labels: 'mol_labels|obj', color: 'mol_color|obj' }[key];
  let m = P.panelMenus[k], it;
  for (const p of path) {
    it = m.find(x => x[0] === 1 && (String(x[1]).replace(/\\\d{3}/g, '').trim() === p.trim() || /^ZZ/.test(String(x[1]))));
    if (!it) return null;
    m = it[2];
  }
  const ph = kind === 'sele' ? 'ZZSEL' : 'ZZOBJ';
  return String(it[2]).replaceAll(ph, row).replaceAll('ZZOTHER', path.at(-1));
}
function mainCmd(path) {
  let m = P.mainMenu, it;
  for (const p of path) { it = m.find(x => x[1] === p); if (!it) return undefined; m = it[2]; }
  if (it[0] === 'radio') return `set ${it[2]}, ${it[3]}`;
  if (it[0] === 'check') return `set ${it[2]}, ${it[3] ?? 1}`;
  return it[2];
}
for (const [key, e] of lessonEx) {
  const sol = SOLUTIONS[key];
  if (!sol) continue;
  const t = newSession();
  for (const f of e.setup.load || []) { const [fn, nm] = f.split(/\s+as\s+/); await t.run(`load ${fn}${nm ? `, ${nm}` : ''}`, 'script'); }
  for (const c of e.setup.run || []) await t.run(c, 'script');
  t.events.length = 0;
  const before = checkState(t, e.checks);
  ok(!before.every(r => r.ok), `${key}: the checks are not all met before the student starts`);
  for (const st of sol.steps) {
    if (st.type) await t.run(st.type, 'cmd');
    else if (st.panel) {
      const real = panelCmd(st.panel[0], st.panel[1], st.panel.slice(2));
      ok(real !== null, `${key}: the menu ${st.panel.join(' > ')} exists`);
      if (st.cmd) ok(real === st.cmd || st.dialog, `${key}: ${st.panel.join(' > ')} runs ${st.cmd} (it runs ${real})`);
      if (real && real.startsWith('cmd.wizard("renaming"')) await t.run(`set_name ${st.panel[0]}, ${st.dialog.value}`, 'menu');
      else await t.run(real, 'menu');
    } else if (st.main) {
      const real = mainCmd(st.main);
      ok(real !== undefined, `${key}: the menu bar item ${st.main.join(' > ')} exists`);
      if (real !== '<python>') ok(real === st.cmd, `${key}: ${st.main.join(' > ')} runs ${st.cmd} (it runs ${real})`);
      await t.run(st.cmd, 'menu');
    } else if (st.button || st.name || st.wizard) await t.run(st.cmd, 'menu');
    else if (st.seq || st.atom) {
      const [obj, what] = st.seq || st.atom;
      const r = t.select(st.seq ? `${obj} and resi ${what} and name CA` : `${obj} and ${what}`);
      const ref = t.refs(r.world, r.mask)[0];
      t.clickAtom(ref.obj.name, ref.i, { fromSeq: !!st.seq });
    }
  }
  const after = checkState(t, e.checks);
  after.forEach((r, i) => ok(r.ok, `${key}: check ${i + 1} passes after the worked solution (${r.say})`));
  (e.questions || []).forEach((q, i) => ok(isRight(q, String(sol.answers?.[i])), `${key}: question ${i + 1} answer ${sol.answers?.[i]} counts as right`));
  // numeric answers must come out of PyMOL's own output, not just out of our head
  const text = outText(t);
  const nums = (text.match(/-?\d+\.?\d*/g) || []).map(Number);
  const fromOutput = { 'files/where': null, 'files/load': null, 'polar/tetrad': null, 'interface/contacts': null, 'measure/angles': null };
  (e.questions || []).forEach((q, i) => {
    if (q.type !== 'number' || key in fromOutput) return;
    ok(nums.some(n => near(n, Number(q.answer), (Number(q.tol) || 0) + 1e-9)), `${key}: answer ${q.answer} can be read from PyMOL's output`);
  });
  if (key === 'files/where') ok((text.match(/\.pdb/g) || []).length === 5, `${key}: ls lists five .pdb files`);
  if (key === 'polar/tetrad') ok(t.objects.get('hb61').items.length === 4 && t.objects.get('hb217').items.length === 4, `${key}: four dashes each`);
  if (key === 'interface/contacts') ok([...t.objects.values()].some(x => x.type === 'distance' && x.items.length === 10), `${key}: ten dashes cross the interface`);
  if (key === 'measure/angles') { const a = t.objects.get('a146'); ok(a && near(a.items[0].value, 111, 0.5), `${key}: the angle object reads 111 degrees`); }
  if (key === 'files/load') ok(/util\.cbc: color \d+, \(chain B\)/.test(text), `${key}: util.cbc colors two chains`);
}
// the routes matter: the same result by the wrong route does not tick a route check
{
  const e = site.lessons.find(l => l.id === 'window').exercises.find(x => x.id === 'look');
  const t = newSession(); await t.run('load 3evg.pdb', 'script'); t.events.length = 0;
  await t.run('reset', 'cmd'); await t.run('orient', 'cmd');
  ok(!checkState(t, e.checks)[0].ok, 'typing reset does not tick "Click the Reset button"');
}
ok(CHECK_TYPES.includes('did') && CHECK_TYPES.includes('aligned'), 'the check types the lessons use exist');

// ---------------------------------------------------------------- 5. the server and the Pages build
const tmp = mkdtempSync(join(tmpdir(), 'pymollab-'));
mkdirSync(join(tmp, 'data'), { recursive: true });
writeFileSync(join(tmp, 'data/lessons.json'), JSON.stringify(site));
let r = await saveLessons(tmp, JSON.stringify(site));
ok(r.status === 200 && r.out.ok, 'the server saves valid lessons');
ok(readdirSync(join(tmp, 'data/backups')).length === 1, 'and keeps a backup of the old file');
r = await saveLessons(tmp, '{"title": 1}');
ok(r.status === 400, 'the server refuses lessons that fail validation');
r = await saveLessons(tmp, 'not json');
ok(r.status === 400, 'the server refuses text that is not JSON');
rmSync(tmp, { recursive: true, force: true });

const srv = createServer(handler(root)).listen(0, '127.0.0.1');
await new Promise(res => srv.once('listening', res));
const base = `http://127.0.0.1:${srv.address().port}`;
let res = await fetch(base + '/');
ok(res.ok && (await res.text()).includes('PyMOL Lab'), 'the home page is served');
res = await fetch(base + '/data/files/3evg.pdb');
ok(res.ok && res.headers.get('content-type').startsWith('text/plain'), 'the .pdb files are served as text');
res = await fetch(base + '/data/pymol/aligns.json');
ok(res.ok && res.headers.get('content-type').startsWith('application/json'), 'the PyMOL data is served');
res = await fetch(base + '/..%2fpackage.json');
ok(res.status === 403 || res.status === 404, 'paths outside the folder are refused');
srv.close();

if (spawnSync('bash', ['--version']).status === 0) {
  const out = mkdtempSync(join(tmpdir(), 'pymollab-site-'));
  execFileSync('bash', [join(root, 'tools/build_pages.sh'), out], { env: { ...process.env, NOINDEX: '1' } });
  ok(!existsSync(join(out, 'admin.html')) && !existsSync(join(out, 'js/admin.js')) && !existsSync(join(out, 'serve.mjs')), 'the Pages build leaves out the dashboard and the server');
  ok(existsSync(join(out, 'js/pymol/gui.js')) && existsSync(join(out, 'vendor/3Dmol-min.js')), 'it includes the practice PyMOL and 3Dmol.js');
  ok(existsSync(join(out, 'data/pymol/aligns.json')) && existsSync(join(out, 'data/files/interface_figure.pml')) && !existsSync(join(out, 'tests')), 'it includes the course files and PyMOL data but not the tests');
  ok(readFileSync(join(out, 'lesson.html'), 'utf8').includes('noindex'), 'NOINDEX=1 adds the noindex tag');
  rmSync(out, { recursive: true, force: true });
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
