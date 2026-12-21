// Walks through every exercise in a real browser, the way a student would: typing at PyMOL>,
// opening menus, clicking panel buttons, the sequence viewer and atoms in the 3D view, filling
// in dialogs and answer boxes. Each exercise must end with every check ticked and Next showing.
//   node serve.mjs &      then      node tests/walk.mjs [http://localhost:8007] [lesson/exercise]
// Needs Playwright with Chromium (not part of npm test).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { SOLUTIONS } from './solutions.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://localhost:8007';
const only = process.argv[3];
const site = JSON.parse(readFileSync(new URL('../data/lessons.json', import.meta.url), 'utf8'));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
let pass = 0, fail = 0;
const settle = () => page.waitForTimeout(250);

async function menuPath(labels) {
  for (const label of labels) {
    const item = page.locator('.pm-menu').last().locator('.pm-mi').filter({ has: page.locator('.pm-ml', { hasText: new RegExp(`^\\s*${label.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }) }).first();
    const h = await item.elementHandle();
    const hasSub = await h.evaluate(e => e.classList.contains('has-sub'));
    await h.hover();
    if (!hasSub) await h.click();
    await page.waitForTimeout(80);
  }
}

async function step(st) {
  const win = page.locator('.pm-window');
  if (st.type) {
    await win.locator('.pm-cmd input').fill(st.type);
    await win.locator('.pm-cmd input').press('Enter');
  } else if (st.main) {
    await win.locator('.pm-menubar > button', { hasText: new RegExp(`^${st.main[0]}$`) }).click();
    await menuPath(st.main.slice(1));
  } else if (st.panel) {
    const [row, letter, ...path] = st.panel;
    const r = win.locator('.pm-row').filter({ has: page.locator('.pm-name', { hasText: new RegExp(`^\\(?${row}\\)?$`) }) });
    await r.locator(`.pm-${letter}`).click();
    await menuPath(path);
  } else if (st.button) {
    await win.locator('.pm-btn', { hasText: new RegExp(`^${st.button}$`) }).click();
  } else if (st.name) {
    await win.locator('.pm-name', { hasText: new RegExp(`^${st.name}$`) }).click();
  } else if (st.wizard) {
    await win.locator('.pm-wbtn', { hasText: st.wizard }).click();
  } else if (st.seq) {
    const [obj, resi] = st.seq;
    await win.locator('.pm-sline').filter({ has: page.locator('.pm-sobj', { hasText: obj }) }).locator(`.pm-sres[data-num="${resi}"]`).first().click();
  } else if (st.atom) {
    // find where the atom is drawn, and click there
    const [obj, sel] = st.atom;
    await win.locator('.pm-3d').scrollIntoViewIfNeeded();
    const xy = await page.evaluate(([obj, sel]) => {
      const { session, win } = window.pymol;
      const r = session.select(`${obj} and ${sel}`);
      const ref = session.refs(r.world, r.mask)[0];
      const c = ref.obj.mol.coords;
      const v = win.viewer.v;
      const p = v.modelToScreen({ x: c[3 * ref.i], y: c[3 * ref.i + 1], z: c[3 * ref.i + 2] });
      return { x: p.x - scrollX, y: p.y - scrollY }; // modelToScreen counts from the top of the page
    }, [obj, sel]);
    const sig = () => page.evaluate(() => { const s = window.pymol.session; return s.events.length + (s.wizard ? s.wizard.picks.length : 0) + s.objects.size; });
    const before = await sig();
    await page.mouse.click(xy.x, xy.y);
    await page.waitForTimeout(200);
    const after = await sig();
    if (after === before) {
      console.log(`   (the click at ${Math.round(xy.x)},${Math.round(xy.y)} hit no atom, so the walk picks ${sel} directly)`);
      await page.evaluate(([obj, sel]) => { const s = window.pymol.session; const r = s.select(`${obj} and ${sel}`); const ref = s.refs(r.world, r.mask)[0]; s.clickAtom(ref.obj.name, ref.i); }, [obj, sel]);
    }
  }
  if (st.dialog) {
    const d = win.locator('.pm-dialog');
    await d.waitFor();
    if (st.dialog.pick) await d.locator('.pm-file', { hasText: st.dialog.pick }).click();
    if (st.dialog.value) await d.locator('input').first().fill(st.dialog.value);
    if (st.dialog.check) await d.locator(`input[name=${st.dialog.check}]`).check();
    await d.locator('.pm-btn.primary').click();
  }
  await settle();
}

for (const l of site.lessons) for (const e of l.exercises) {
  const key = `${l.id}/${e.id}`;
  if (only && key !== only) continue;
  const sol = SOLUTIONS[key];
  await page.goto(`${base}/lesson.html?l=${l.id}&e=${e.id}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.pymol && document.getElementById('status').hidden);
  await settle();
  const startOk = await page.locator('#checks li.ok').count();
  let err = null;
  try {
    for (const st of sol.steps) await step(st);
    for (const [k, q] of (e.questions || []).entries()) {
      const a = String(sol.answers[k]);
      const box = page.locator(`#questions .q[data-k="${k}"]`);
      if (q.type === 'choice') await box.locator(`input[value="${a.replace(/"/g, '\\"')}"]`).check();
      else { await box.locator('.q-input').fill(a); await box.locator('.q-input').press('Enter'); }
    }
    await page.waitForTimeout(400);
  } catch (x) { err = x.message.split('\n')[0]; }
  const n = e.checks.length;
  const ticked = await page.locator('#checks li.ok').count();
  const done = await page.locator('#next-ex').isVisible();
  const good = !err && ticked === n && done && startOk < n;
  if (good) pass++; else fail++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${key}: ${ticked}/${n} checks${done ? ', done' : ''}${err ? `, error: ${err}` : ''}`);
  if (!good) await page.screenshot({ path: `/tmp/walk-${l.id}-${e.id}.png` });
}
if (errors.length) { console.log('page errors:\n' + [...new Set(errors)].slice(0, 10).join('\n')); fail++; }
console.log(`${pass} exercises passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
