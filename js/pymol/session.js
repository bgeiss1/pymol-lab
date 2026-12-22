// The practice PyMOL session: objects, selections, settings, the command line and the menus
// (which run the same commands), plus the checks lessons run against it. No DOM here, so the
// tests drive it from Node exactly as a student drives it in the browser.
import { Molecule, parsePDB } from './molecule.js';
import { parseSelection, evaluate, SelectionError, RESERVED, AA1 } from './select.js';
import { parseLine, unquote, splitTop } from './parse.js';
import { resolveColor, autoColor, elementColor, paletteColor, cycleColor, pymolData, hex, colorNameByIndex } from './colors.js';
import { kabsch, applyTTT, rmsd } from './fit.js';

export const REPS = ['lines', 'sticks', 'spheres', 'surface', 'mesh', 'dots', 'cartoon', 'ribbon', 'labels', 'nonbonded', 'nb_spheres', 'cell'];
const REP_ALIAS = { wire: 'lines', licorice: 'sticks', label: 'labels', line: 'lines', stick: 'sticks', sphere: 'spheres', dash: 'dashes' };
const BIT = Object.fromEntries(REPS.map((r, i) => [r, 1 << i]));
export const repBit = r => BIT[REP_ALIAS[r] || r];
export const CARTOON_TYPES = ['automatic', 'skip', 'loop', 'rectangle', 'oval', 'tube', 'arrow', 'dumbbell', 'putty', 'cylinder'];
export const HOME = '/Users/student/MIP662/pymol';

class PyErr extends Error {}

// One flattened view of every molecule object, for the selection language.
class World {
  constructor(s) {
    const mols = s.molecules();
    let n = 0;
    for (const o of mols) n += o.mol.n;
    this.n = n;
    this.objs = mols;
    this.offset = new Map();
    const A = k => new Array(n);
    this.obj = A(); this.name = A(); this.resn = A(); this.resi = A(); this.chain = A(); this.segi = A(); this.alt = A(); this.elem = A(); this.ss = A();
    this.hetatm = A(); this.polymer = A(); this.bb = A(); this.adj = A(); this.residueKey = A(); this.chainKey = A(); this.segKey = A(); this.molKey = A(); this.enabled = A();
    this.resv = new Int32Array(n); this.b = new Float32Array(n); this.q = new Float32Array(n); this.id = new Int32Array(n); this.index = new Int32Array(n); this.rank = new Int32Array(n);
    this.donor = new Uint8Array(n); this.acceptor = new Uint8Array(n); this.coords = new Float32Array(3 * n);
    this.objIndex = new Int32Array(n); this.local = new Int32Array(n);
    let g = 0;
    mols.forEach((o, oi) => {
      const m = o.mol;
      this.offset.set(o.name, g);
      const frag = fragments(m);
      for (let i = 0; i < m.n; i++, g++) {
        this.obj[g] = o.name; this.objIndex[g] = oi; this.local[g] = i;
        this.name[g] = m.name[i]; this.resn[g] = m.resn[i]; this.resi[g] = m.resi[i]; this.resv[g] = m.resv[i]; this.chain[g] = m.chain[i]; this.segi[g] = m.segi[i];
        this.alt[g] = m.alt[i]; this.elem[g] = m.elem[i]; this.ss[g] = m.ss[i]; this.hetatm[g] = m.hetatm[i]; this.polymer[g] = m.polymer[i]; this.bb[g] = m.bb[i];
        this.b[g] = m.b[i]; this.q[g] = m.q[i]; this.id[g] = m.id[i]; this.index[g] = i + 1; this.rank[g] = i;
        this.donor[g] = m.donor[i]; this.acceptor[g] = m.acceptor[i];
        this.coords[3 * g] = m.coords[3 * i]; this.coords[3 * g + 1] = m.coords[3 * i + 1]; this.coords[3 * g + 2] = m.coords[3 * i + 2];
        this.adj[g] = m.adj[i].map(j => j + g - i);
        this.residueKey[g] = `${o.name}/${m.resIndex[i]}`;
        this.chainKey[g] = `${o.name}/${m.segi[i]}/${m.chain[i]}`;
        this.segKey[g] = `${o.name}/${m.segi[i]}`;
        this.molKey[g] = `${o.name}/${frag[i]}`;
        this.enabled[g] = o.enabled;
      }
    });
    this.objectNames = s.order.slice();
    this.named = new Map();
    for (const [name, sel] of s.selections) this.named.set(name, s.selMask(sel, this));
    this.s = s;
  }
  visible(i) { const o = this.objs[this.objIndex[i]]; return o.enabled && o.reps[this.local[i]] !== 0; }
  hasRep(i, r) { const o = this.objs[this.objIndex[i]]; const b = repBit(r); return !!b && !!(o.reps[this.local[i]] & b); }
  hasCarbon(i) { const k = this.residueKey[i]; for (let j = i; j >= 0 && this.residueKey[j] === k; j--) if (this.elem[j] === 'C') return true; for (let j = i + 1; j < this.n && this.residueKey[j] === k; j++) if (this.elem[j] === 'C') return true; return false; }
  residueRuns() {
    const runs = [];
    let cur = null, last = null;
    for (let i = 0; i < this.n; i++) {
      const ck = this.chainKey[i];
      if (ck !== last) { cur = []; runs.push(cur); last = ck; }
      if (!cur.length || this.residueKey[cur[cur.length - 1][0]] !== this.residueKey[i]) cur.push([i]);
      else cur[cur.length - 1].push(i);
    }
    return runs;
  }
  ref(g) { return { obj: this.objs[this.objIndex[g]], i: this.local[g] }; }
}

function fragments(m) {
  const f = new Int32Array(m.n).fill(-1);
  let k = 0;
  for (let i = 0; i < m.n; i++) {
    if (f[i] >= 0) continue;
    const st = [i]; f[i] = k;
    while (st.length) { const a = st.pop(); for (const b of m.adj[a]) if (f[b] < 0) { f[b] = k; st.push(b); } }
    k++;
  }
  return f;
}

const fmt5 = v => (Math.round(v * 1e5) / 1e5).toFixed(5);
const num = (v, d) => { if (v === undefined || v === null || v === '') return d; const x = Number(unquote(String(v))); return Number.isFinite(x) ? x : d; };
const truthy = v => ['1', 'on', 'true', 'yes'].includes(String(unquote(String(v ?? ''))).toLowerCase());

export class Session {
  constructor({ fetchFile, derived = {}, files = [], aligns = [] } = {}) {
    this.fetchFile = fetchFile;           // async (name, 'text') -> string
    this.derived = derived;               // per course file: bonds, ss, polar contacts from real PyMOL
    this.aligns = aligns;                 // align/super results recorded from real PyMOL
    this.objects = new Map();
    this.order = [];                      // object names in panel order
    this.selections = new Map();          // name -> Map(objName -> Set(local index))
    this.selEnabled = new Map();
    this.settings = {};
    this.objSettings = new Map();         // obj -> { setting: value }
    this.resetSettings();
    this.out = [];                        // the output window: { text, kind }
    this.history = [];
    this.events = [];
    this.listeners = new Set();
    this.cwd = HOME;
    this.files = new Map(files.map(f => [f, { kind: 'course' }]));
    this.made = [];                       // files this session wrote (png, pdb, pml): {name, kind, data}
    this.scenes = new Map();
    this.wizard = null;
    this.loadCount = 0;
    this.measureCount = 0;
    this.log = null;                      // open log file: {name, lines}
    this.viewRequests = [];
    this.view = null;                     // filled in by the viewer: 18 numbers like get_view
    this.seqView = false;
    this.cache = new Map();
    this.busy = Promise.resolve();
  }

  resetSettings() {
    const P = pymolData();
    this.settings = {};
    for (const [k, v] of Object.entries(P?.settings || {})) this.settings[k] = v.value;
    this.defaults = { ...this.settings };
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what = 'change', extra = {}) { for (const fn of this.listeners) fn(what, extra); }
  print(text, kind = 'out') { for (const line of String(text).split('\n')) this.out.push({ text: line, kind }); if (this.out.length > 2000) this.out.splice(0, this.out.length - 2000); this.emit('output'); }
  error(text) { this.print(text, 'err'); }
  note(text) { this.print(text, 'note'); }
  // data.name (an object or setting name) is kept as target, so it cannot replace the event name
  event(name, data = {}) { const { name: target, ...rest } = data; this.events.push({ ...rest, ...(target !== undefined ? { target } : {}), name }); this.emit('event', { name }); }

  molecules() { return this.order.map(n => this.objects.get(n)).filter(o => o && o.type === 'molecule'); }
  world() { return (this._world && this._worldStamp === this.stamp) ? this._world : (this._world = new World(this), this._worldStamp = this.stamp, this._world); }
  touch() { this.stamp = (this.stamp || 0) + 1; }

  // ------------------------------------------------------------------ selections
  // Returns { world, mask, count }. Throws PyErr with PyMOL's wording.
  select(text, { world } = {}) {
    const w = world || this.world();
    const t = String(text ?? 'all').trim() || 'all';
    let ast;
    try { ast = parseSelection(t); } catch (e) { throw new PyErr(` Error: Malformed selection.`); }
    let mask;
    try { mask = evaluate(w, ast); } catch (e) {
      if (e instanceof SelectionError) throw new PyErr(` Selector-Error: ${e.message}\n( ${t} )<--`);
      throw e;
    }
    let count = 0; for (let i = 0; i < mask.length; i++) count += mask[i];
    return { world: w, mask, count };
  }
  // stored selection -> mask for a world
  selMask(sel, w) {
    const m = new Uint8Array(w.n);
    for (const [obj, set] of sel) { const off = w.offset.get(obj); if (off === undefined) continue; for (const i of set) m[off + i] = 1; }
    return m;
  }
  storeSelection(name, w, mask) {
    const sel = new Map();
    for (let g = 0; g < w.n; g++) if (mask[g]) { const o = w.obj[g]; if (!sel.has(o)) sel.set(o, new Set()); sel.get(o).add(w.local[g]); }
    this.selections.set(name, sel);
    this.selEnabled.set(name, true);
    if (!this.order.includes(name)) this.order.push(name);
    this.touch();
  }
  // a left click on an atom in the 3D view, or on a residue in the sequence viewer
  clickAtom(objName, i, { fromSeq = false } = {}) {
    const o = this.objects.get(objName);
    if (!o || o.type !== 'molecule') return;
    const ref = { obj: o, i };
    if (this.wizard?.type === 'measurement' && !fromSeq) { wizardPick(this, ref); return; }
    const m = o.mol;
    this.print(` You clicked /${o.name}/${m.segi[i]}/${m.chain[i]}/${m.resn[i]}\`${m.resi[i]}${fromSeq ? '' : '/' + m.name[i]}`);
    const mode = fromSeq ? 1 : Number(this.settings.mouse_selection_mode);
    const same = j => mode === 0 ? j === i : mode === 2 ? m.chain[j] === m.chain[i] && m.segi[j] === m.segi[i] : mode === 3 ? m.segi[j] === m.segi[i] : mode === 4 || mode === 5 ? true : mode === 6 ? m.resIndex[j] === m.resIndex[i] && m.name[j] === 'CA' : m.resIndex[j] === m.resIndex[i];
    const group = []; for (let j = 0; j < m.n; j++) if (same(j)) group.push(j);
    let sel = this.selections.get('sele');
    if (!sel || !this.selEnabled.get('sele')) { sel = new Map(); this.selections.set('sele', sel); }
    const set = sel.get(o.name) || new Set(); sel.set(o.name, set);
    const had = set.has(group.find(j => mode !== 6 || m.name[j] === 'CA') ?? i);
    for (const j of group) had ? set.delete(j) : set.add(j);
    this.selEnabled.set('sele', true);
    if (!this.order.includes('sele')) this.order.push('sele');
    this.touch(); this.emit('objects'); this.emit('look');
    let n = 0; for (const x of sel.values()) n += x.size;
    this.event('click', { object: o.name, resi: m.resi[i], chain: m.chain[i], atom: m.name[i], added: !had, count: n, via: fromSeq ? 'seq' : 'mouse' });
    this.log?.lines.push(`cmd.select('sele',"${had ? '(sele) and not ' : '(sele) or '}byres(/${o.name}/${m.segi[i]}/${m.chain[i]}/${m.resi[i]}/${m.name[i]})",enable=1)`);
  }
  // A drag across the sequence viewer. PyMOL takes the whole range the drag covered and lets
  // the residue it started on decide: if that one was not in (sele) the range goes in, if it
  // was, the range comes out. One printed line and one logged command, not one per residue.
  dragSelect(objName, cas) {
    const o = this.objects.get(objName);
    if (!o || o.type !== 'molecule' || !cas.length) return;
    if (this.wizard?.type === 'measurement') return;
    const m = o.mol, a = cas[0];
    this.print(` You clicked /${o.name}/${m.segi[a]}/${m.chain[a]}/${m.resn[a]}\`${m.resi[a]}`);
    let sel = this.selections.get('sele');
    if (!sel || !this.selEnabled.get('sele')) { sel = new Map(); this.selections.set('sele', sel); }
    const set = sel.get(o.name) || new Set(); sel.set(o.name, set);
    const add = !set.has(a);
    const want = new Set(cas.map(ca => m.resIndex[ca]));
    for (let j = 0; j < m.n; j++) if (want.has(m.resIndex[j])) add ? set.add(j) : set.delete(j);
    this.selEnabled.set('sele', true);
    if (!this.order.includes('sele')) this.order.push('sele');
    this.touch(); this.emit('objects'); this.emit('look');
    let n = 0; for (const x of sel.values()) n += x.size;
    // one event per residue, so a check counting clicks sees a drag the same way it sees clicks
    for (const ca of cas) this.event('click', { object: o.name, resi: m.resi[ca], chain: m.chain[ca], atom: m.name[ca], added: add, count: n, via: 'seq' });
    this.log?.lines.push(`cmd.select('sele',"${add ? '(sele) or ' : '(sele) and not '}byres(${o.name} and resi ${cas.map(c => m.resi[c]).join('+')})",enable=1)`);
  }
  // A left click on empty space in the 3D view. As in PyMOL this clears the selection you were
  // building: the indicators go, and the next atom clicked starts a new (sele). Same effect as
  // the deselect command, so the wizard (which picks atoms of its own) is left alone.
  backgroundClick() {
    if (this.wizard) return false;
    if (![...this.selEnabled.values()].some(Boolean)) return false;
    for (const n of this.selEnabled.keys()) this.selEnabled.set(n, false);
    this.emit('objects'); this.emit('look');
    this.event('deselect', { via: 'mouse' });
    this.log?.lines.push('cmd.deselect()');
    return true;
  }
  // a measurement object's atoms, written as a selection, so zoom d1 works as in PyMOL
  measureAsSelection(sel) {
    const mo = this.objects.get(unquote(String(sel)));
    if (!mo || mo.type === 'molecule' || !mo.items?.length) return sel;
    const parts = new Map();
    for (const it of mo.items) for (const a of it.atoms) { if (!parts.has(a.obj.name)) parts.set(a.obj.name, new Set()); parts.get(a.obj.name).add(a.i + 1); }
    return [...parts].map(([o, set]) => `(${o} and index ${[...set].join('+')})`).join(' or ');
  }
  // per-object atom lists for a mask
  byObject(w, mask) {
    const out = new Map();
    for (let g = 0; g < w.n; g++) if (mask[g]) { const o = w.objs[w.objIndex[g]]; if (!out.has(o)) out.set(o, []); out.get(o).push(w.local[g]); }
    return out;
  }

  // ------------------------------------------------------------------ running commands
  // via: 'cmd' typed at PyMOL>, 'menu' from a menu or button, 'script' from a .pml file
  async run(line, via = 'cmd') {
    const job = this.busy.then(() => this._run(line, via));
    this.busy = job.catch(() => {});
    return job;
  }

  async _run(line, via) {
    const text = String(line);
    if (via === 'cmd') {
      this.print(`PyMOL>${text}`, 'cmd');
      if (text.trim()) this.history.push(text);
    }
    if (this.log && via !== 'script' && text.trim() && !/^\s*log_(open|close)/.test(text)) this.log.lines.push(via === 'menu' ? text : text);
    for (const st of parseLine(text)) {
      try {
        await this.exec(st, via);
      } catch (e) {
        if (e instanceof PyErr) this.error(e.message);
        else { this.error(` Error: ${e.message}`); console.error(e); }
        this.event('error', { via, command: st.name });
      }
    }
    this.emit('ran');
  }

  async exec(st, via) {
    if (st.form === 'comment') return;
    if (st.form === 'python') return this.python(st.text);
    const name = st.name;
    const raw = a => (a && typeof a === 'object' && !Array.isArray(a) && a.raw !== undefined ? a.raw : a);
    st.args = st.args.map(raw);
    for (const k of Object.keys(st.kw)) { if (k === '_self') delete st.kw[k]; else st.kw[k] = raw(st.kw[k]); }
    const quiet = st.form === 'py' ? num(st.kw.quiet, 1) : num(st.kw.quiet, 0);
    const fn = COMMANDS[name] || COMMANDS[ALIASES[name]];
    if (!fn) {
      if (st.form === 'py') { this.note(` This practice PyMOL does not have ${st.ns === 'cmd' ? 'cmd.' : ''}${name}(). Real PyMOL does.`); return; }
      if ((pymolData().commands || []).includes(name)) { this.note(` This practice PyMOL does not have the ${name} command. Real PyMOL does.`); this.event('unknownCommand', { via, command: name, real: true }); return; }
      const rest = st.text.slice(name.length);
      if (rest.trim()) {
        // PyMOL hands an unknown word to Python, which reports a syntax error
        this.error(`  File "toplevel", line 1\n    ${st.text}\n${' '.repeat(4 + name.length + 1)}${'^'.repeat(Math.max(1, Math.min(st.text.length - name.length - 1, (rest.trim().split(/[\s,]/)[0] || 'x').length)))}\nSyntaxError: invalid syntax`);
      } else this.error(`NameError: name '${name}' is not defined`);
      this.event('unknownCommand', { via, command: name });
      return;
    }
    const canon = COMMANDS[name] ? name : ALIASES[name];
    await fn.call(this, st.args, st.kw, { via, quiet, form: st.form, canon });
    this.event('command', { command: canon, via, args: st.args, kw: st.kw });
  }

  python(text) {
    const m = /^print\s*\((.*)\)\s*$/s.exec(text.trim());
    if (m) {
      const parts = splitTop(m[1], ',').map(x => x.trim());
      if (parts.every(p => /^(["']).*\1$/.test(p) || /^-?[\d.]+$/.test(p))) { this.print(parts.map(unquote).join(' ')); return; }
    }
    this.note(' This practice PyMOL runs PyMOL commands, not general Python. Real PyMOL runs Python here too.');
  }

  // ------------------------------------------------------------------ helpers commands share
  objOrSel(text) { return this.select(text || 'all'); }
  need(cond, msg) { if (!cond) throw new PyErr(msg); }
  validName(name) {
    const n = unquote(name);
    if (RESERVED.has(n.toLowerCase()) || ['x', 'y', 'z', 'b', 'q'].includes(n)) { this.print(` Warning: '${n}' is a reserved keyword, appending underscore`); return n + '_'; }
    return n.replace(/[^\w.+\-]/g, '_');
  }
  addObject(o) {
    if (this.objects.has(o.name)) this.removeObject(o.name);
    this.objects.set(o.name, o);
    this.order.push(o.name);
    this.touch();
    this.emit('objects');
  }
  removeObject(name) {
    this.objects.delete(name);
    this.order = this.order.filter(n => n !== name);
    for (const sel of this.selections.values()) sel.delete(name);
    this.objSettings.delete(name);
    this.touch();
  }
  setting(name, obj = null) {
    if (obj && this.objSettings.get(obj)?.[name] !== undefined) return this.objSettings.get(obj)[name];
    return this.settings[name];
  }
  get bgRGB() { const v = String(this.settings.bg_rgb); return v.startsWith('0x') ? parseInt(v.slice(2), 16) : (resolveColor(v)?.rgb ?? 0); }

  // what a new molecule object shows: cartoon on the polymer, sticks for ligands, nonbonded for water
  defaultLook(o) {
    const m = o.mol;
    const carbon = autoColor(this.loadCount++);
    for (let i = 0; i < m.n; i++) {
      o.reps[i] = m.polymer[i] ? BIT.cartoon : (/^(HOH|WAT)$/.test(m.resn[i]) ? BIT.nonbonded : BIT.sticks);
      o.color[i] = m.elem[i] === 'C' ? carbon : elementColor(m.elem[i]);
    }
    o.carbon = carbon;
  }

  newMolecule(name, mol, file) {
    const o = { type: 'molecule', name, mol, file, enabled: true, reps: new Uint16Array(mol.n), color: new Uint32Array(mol.n), labels: new Array(mol.n).fill(null), cartoon: new Array(mol.n).fill('automatic') };
    this.defaultLook(o);
    return o;
  }

  // a file name typed by the student, relative to the working folder
  resolveFile(f) {
    let p = unquote(f).replace(/^~/, '/Users/student');
    if (!p.startsWith('/')) p = this.cwd.replace(/\/$/, '') + '/' + p;
    const parts = [];
    for (const seg of p.split('/')) { if (!seg || seg === '.') continue; if (seg === '..') parts.pop(); else parts.push(seg); }
    const full = '/' + parts.join('/');
    const dir = full.slice(0, full.lastIndexOf('/')) || '/';
    const base = full.slice(full.lastIndexOf('/') + 1);
    return { full, dir, base, here: dir === HOME };
  }
  fileExists(f) { const r = this.resolveFile(f); return r.here && (this.files.has(r.base) || this.made.some(m => m.name === r.base)); }
  makeFile(name, kind, data) {
    const r = this.resolveFile(name);
    this.made = this.made.filter(m => m.name !== r.base);
    this.made.push({ name: r.base, kind, data, dir: r.dir });
    this.emit('files');
    return r;
  }
  async readText(name) {
    const r = this.resolveFile(name);
    const own = this.made.find(m => m.name === r.base && m.dir === r.dir);
    if (own) return typeof own.data === 'string' ? own.data : '';
    if (!r.here || !this.files.has(r.base)) return null;
    if (!this.cache.has(r.base)) this.cache.set(r.base, this.fetchFile(r.base, 'text'));
    return this.cache.get(r.base);
  }

  requestView(kind, data = {}) { this.viewRequests.push({ kind, ...data }); this.emit('view'); }

  // atoms of a mask as one list of { obj, i } (in world order)
  refs(w, mask) { const out = []; for (let g = 0; g < w.n; g++) if (mask[g]) out.push(w.ref(g)); return out; }
  xyz(ref) { const c = ref.obj.mol.coords; return [c[3 * ref.i], c[3 * ref.i + 1], c[3 * ref.i + 2]]; }
  atomName(ref) { const m = ref.obj.mol, i = ref.i; return `/${ref.obj.name}/${m.segi[i]}/${m.chain[i]}/${m.resn[i]}\`${m.resi[i]}/${m.name[i]}`; }

  oneAtom(text, k) {
    const r = this.select(text);
    if (r.count !== 1) throw new PyErr(r.count ? ` Error: Selection ${k} contains more than one atom.` : ` Error: Selection ${k} contains no atoms.`);
    return this.refs(r.world, r.mask)[0];
  }

  // ------------------------------------------------------------------ checks (lessons)
  check(c) { try { return !!CHECKS[c.type]?.(this, c); } catch { return false; } }
}

// ------------------------------------------------------------------ geometry
export const geom = {
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  angle(a, b, c) {
    const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const d = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v));
    return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
  },
  dihedral(p0, p1, p2, p3) {
    const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
    const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const b0 = sub(p0, p1), b1 = sub(p2, p1), b2 = sub(p3, p2);
    const nb1 = Math.hypot(...b1); const b1n = b1.map(x => x / nb1);
    const v = sub(b0, b1n.map(x => x * dot(b0, b1n))), w = sub(b2, b1n.map(x => x * dot(b2, b1n)));
    const x = dot(v, w), y = dot(cross(b1n, v), w);
    return Math.atan2(y, x) * 180 / Math.PI;
  }
};

// ------------------------------------------------------------------ the commands
const ALIASES = { dist: 'distance', show_as: 'as', color_deep: 'color', label2: 'label', 'util.cba': 'util.cba', 'util.color_chains': 'util.cbc', reinit: 'reinitialize', h_add: 'h_add', super: 'super', delete_last: 'wizard.delete_last' };

const COMMANDS = {
  async load(args, kw, ctx) {
    const file = unquote(args[0] ?? kw.filename ?? '');
    this.need(file, ' Error: please give a file name, for example: load 3evg.pdb');
    const r = this.resolveFile(file);
    let objName = unquote(args[1] ?? kw.object ?? '') || r.base.replace(/\.(pdb|ent|cif|pdb\.gz)$/i, '');
    const text = await this.readText(file);
    if (text === null) {
      if (/\.(cif|mmtf|bcif|sdf|mol2|xyz|pse|pdbqt)$/i.test(file) && !this.fileExists(file)) throw new PyErr(` Error: failed to open file "${file}"`);
      throw new PyErr(` Error: failed to open file "${file}"`);
    }
    if (/\.(pml|py)$/i.test(r.base)) throw new PyErr(` Error: "${r.base}" is a script. Run it with @${r.base} (or File > Run Script...), not load.`);
    let atoms;
    try { atoms = parsePDB(text); } catch { throw new PyErr(` Error: the practice PyMOL reads PDB files only, and "${r.base}" has no atoms in PDB format.`); }
    objName = this.validName(objName);
    if (this.objects.has(objName) && this.objects.get(objName).type === 'molecule') {
      this.note(` This practice PyMOL keeps one state per object. Real PyMOL would add "${r.base}" to "${objName}" as state 2. Here the old object was replaced.`);
    }
    const der = this.derived[r.base];
    const o = this.newMolecule(objName, new Molecule(atoms, der), r.base);
    o.loadN = o.mol.n;
    const first = !this.molecules().length;
    this.addObject(o);
    if (!quietOf(ctx)) this.print(` CmdLoad: "${r.base}" loaded as "${objName}".`);
    if (first) this.requestView('zoom', { selection: objName, first: true });
    this.event('load', { file: r.base, object: objName, via: ctx.via });
  },

  async fetch(args, kw, ctx) {
    const code = unquote(args[0] ?? kw.code ?? '').toLowerCase();
    this.need(code, ' Error: give a PDB code, for example: fetch 1ubq');
    this.print(` Warning: failed to fetch from https://files.rcsb.org/download/${code}.cif.gz`);
    this.error(` Error-fetch: unable to load '${code}'.`);
    this.note(` This practice PyMOL has no internet, so fetch always fails here. In real PyMOL, "fetch ${code}" downloads ${code.toUpperCase()} from the PDB and loads it. Use load with the course files instead.`);
    this.event('fetch', { code, via: ctx.via });
  },

  async delete(args, kw, ctx) {
    const pat = unquote(args[0] ?? kw.name ?? '');
    this.need(pat, ' Error: give a name to delete, or "all".');
    const re = pat === 'all' ? /.*/ : new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    const names = this.order.filter(n => re.test(n));
    for (const n of names) { if (this.selections.has(n)) { this.selections.delete(n); this.selEnabled.delete(n); this.order = this.order.filter(x => x !== n); } else this.removeObject(n); }
    if (pat === 'all') this.loadCount = 0;
    this.touch();
    this.emit('objects');
    this.event('delete', { names, via: ctx.via });
  },

  async show(args, kw, ctx) { repCommand.call(this, 'show', args, kw, ctx); },
  async hide(args, kw, ctx) { repCommand.call(this, 'hide', args, kw, ctx); },
  async as(args, kw, ctx) { repCommand.call(this, 'as', args, kw, ctx); },

  async color(args, kw, ctx) {
    const cname = unquote(args[0] ?? kw.color ?? '');
    const sel = args[1] ?? kw.selection ?? 'all';
    if (cname.toLowerCase() === 'atomic') return colorAtomic.call(this, sel, ctx);
    const c = cname.toLowerCase() === 'auto' ? { rgb: autoColor(this.loadCount++) } : resolveColor(cname);
    if (!c) throw new PyErr(' Error: Unknown color.');
    const mo = this.objects.get(unquote(sel));
    if (mo && mo.type !== 'molecule') {
      mo.color = c.rgb;
      if (!quietOf(ctx)) this.print(' Executive: Colored 1 object.');
      this.touch(); this.emit('look');
      this.event('color', { color: c.rgb, colorName: cname.toLowerCase(), selection: sel, count: 0, object: mo.name, via: ctx.via });
      return;
    }
    const r = this.select(sel);
    for (const [o, list] of this.byObject(r.world, r.mask)) for (const i of list) o.color[i] = c.rgb;
    const measured = colorMeasurements.call(this, sel, c.rgb);
    if (!quietOf(ctx)) this.print(` Executive: Colored ${r.count} atoms${measured ? ` and ${measured} object${measured > 1 ? 's' : ''}` : ''}.`);
    this.touch(); this.emit('look');
    this.event('color', { color: c.rgb, colorName: cname.toLowerCase(), selection: sel, count: r.count, via: ctx.via });
  },

  async bg_color(args, kw, ctx) {
    const c = resolveColor(unquote(args[0] ?? kw.color ?? 'black'));
    if (!c) throw new PyErr(' Error: Unknown color.');
    this.settings.bg_rgb = '0x' + c.rgb.toString(16).padStart(6, '0');
    this.emit('look');
    this.event('bg_color', { color: c.rgb, via: ctx.via });
  },

  async set(args, kw, ctx) {
    const name = unquote(args[0] ?? kw.name ?? '');
    let value = args.length > 1 ? args[1] : (kw.value ?? '1');
    const target = unquote(args[2] ?? kw.selection ?? '');
    if (!(name in this.settings)) {
      if (KNOWN_SETTINGS.has(name)) { this.settings[name] = String(value); this.defaults[name] ??= ''; }
      else throw new PyErr(`Error: unknown Setting: '${name}'.`);
    }
    value = normSetting(this.defaults[name], unquote(String(value)));
    if (pymolData().settings[name]?.type === 5 && /^-\d+$/.test(value)) value = ({ '-1': 'default', '-6': 'front', '-7': 'back' })[value] ?? value;
    if (pymolData().settings[name]?.type === 5 && /^-?\d+$/.test(value) && Number(value) >= 0) { const c = resolveColor(value); if (c?.name) value = c.name; }
    if (pymolData().settings[name]?.type === 5 && !['default', 'front', 'back', '-1'].includes(value) && !resolveColor(value)) throw new PyErr(' Error: Unknown color.');
    if (target) {
      const objs = this.order.filter(n => n === target || (target.includes('*') && new RegExp('^' + target.replace(/\*/g, '.*') + '$').test(n)));
      if (!objs.length) { this.select(target); }
      for (const o of objs.length ? objs : this.molecules().map(o => o.name)) { const s = this.objSettings.get(o) || {}; s[name] = value; this.objSettings.set(o, s); }
      if (!quietOf(ctx)) this.print(` Setting: ${name} set to ${showSetting(value)} in object "${objs[0] || target}".`);
    } else {
      this.settings[name] = value;
      if (!quietOf(ctx)) this.print(` Setting: ${name} set to ${showSetting(value)}.`);
    }
    if (name === 'seq_view') this.seqView = truthy(value);
    this.emit('look'); this.emit('settings');
    this.event('set', { setting: name, value, object: target || null, via: ctx.via });
  },

  async unset(args, kw, ctx) {
    const name = unquote(args[0] ?? '');
    if (!(name in this.settings)) throw new PyErr(`Error: unknown Setting: '${name}'.`);
    const target = unquote(args[1] ?? '');
    if (target) { const s = this.objSettings.get(target); if (s) delete s[name]; }
    else this.settings[name] = this.defaults[name];
    if (!quietOf(ctx)) this.print(target ? ` Setting: ${name} unset in object "${target}".` : ` Setting: ${name} restored to default (${showSetting(this.defaults[name])})`);
    if (name === 'seq_view') this.seqView = truthy(this.settings.seq_view);
    this.emit('look'); this.emit('settings');
    this.event('set', { setting: name, value: this.defaults[name], object: target || null, via: ctx.via });
  },

  async get(args, kw, ctx) {
    const name = unquote(args[0] ?? '');
    if (!(name in this.settings)) throw new PyErr(`Error: unknown Setting: '${name}'.`);
    const obj = unquote(args[1] ?? '');
    this.print(` get: ${name} = ${showSetting(this.setting(name, obj || null))}${obj ? ` in object ${obj}` : ''}`);
    this.event('get', { setting: name, via: ctx.via });
  },

  async select(args, kw, ctx) {
    let name, sel;
    if (args.length >= 2) { name = args[0] === null ? nextName(this, 'sel') : unquote(args[0]); sel = args.slice(1).join(','); }
    else { name = 'sele'; sel = args[0] ?? kw.selection ?? ''; }
    if (kw.name) name = unquote(kw.name);
    if (kw.selection) sel = kw.selection;
    this.need(String(sel).trim(), ' Error: give a selection, for example: select myres, resi 50-60');
    name = this.validName(name);
    if (this.objects.has(name)) throw new PyErr(` Error: "${name}" is the name of an object. Pick another name for the selection.`);
    const r = this.select(sel);
    this.storeSelection(name, r.world, r.mask);
    if (!quietOf(ctx) || ctx.form === 'cmd') this.print(` Selector: selection "${name}" defined with ${r.count} atoms.`);
    this.emit('objects'); this.emit('look');
    this.event('select', { name, selection: sel, count: r.count, via: ctx.via });
  },

  async deselect(args, kw, ctx) {
    for (const n of this.selEnabled.keys()) this.selEnabled.set(n, false);
    this.emit('objects'); this.emit('look');
    this.event('deselect', { via: ctx.via });
  },

  async enable(args, kw, ctx) { toggle.call(this, args[0] ?? 'all', true, ctx); },
  async disable(args, kw, ctx) { toggle.call(this, args[0] ?? 'all', false, ctx); },
  async toggle(args, kw, ctx) {
    const n = unquote(args[0] ?? '');
    const o = this.objects.get(n);
    toggle.call(this, n, o ? !o.enabled : !this.selEnabled.get(n), ctx);
  },

  async set_name(args, kw, ctx) {
    const a = unquote(args[0] ?? ''), b = this.validName(args[1] ?? '');
    this.need(a && b, ' Error: give the old name and the new name, for example: set_name 3evg, mtase');
    if (this.objects.has(a)) {
      const o = this.objects.get(a); o.name = b;
      this.objects.delete(a); this.objects.set(b, o);
      this.order = this.order.map(n => (n === a ? b : n));
      for (const sel of this.selections.values()) if (sel.has(a)) { sel.set(b, sel.get(a)); sel.delete(a); }
      if (this.objSettings.has(a)) { this.objSettings.set(b, this.objSettings.get(a)); this.objSettings.delete(a); }
    } else if (this.selections.has(a)) {
      this.selections.set(b, this.selections.get(a)); this.selections.delete(a);
      this.selEnabled.set(b, this.selEnabled.get(a)); this.selEnabled.delete(a);
      this.order = this.order.map(n => (n === a ? b : n));
    } else throw new PyErr(` Error: object or selection "${a}" not found.`);
    this.touch(); this.emit('objects');
    this.event('rename', { from: a, to: b, via: ctx.via });
  },

  async create(args, kw, ctx) { await copyOut.call(this, args, kw, ctx, false); },
  async extract(args, kw, ctx) { await copyOut.call(this, args, kw, ctx, true); },

  async remove(args, kw, ctx) {
    const r = this.select(args[0] ?? kw.selection ?? '');
    for (const [o, list] of this.byObject(r.world, r.mask)) {
      const keep = new Set(list);
      replaceAtoms.call(this, o, i => !keep.has(i));
      if (!quietOf(ctx)) this.print(` Remove: eliminated ${list.length} atoms in model "${o.name}".`);
    }
    this.touch(); this.emit('objects');
    this.event('remove', { count: r.count, via: ctx.via });
  },

  async orient(args, kw, ctx) { const sel = this.measureAsSelection(args[0] ?? kw.selection ?? 'all'); this.select(sel); this.requestView('orient', { selection: sel }); this.event('orient', { selection: sel, via: ctx.via }); },
  async zoom(args, kw, ctx) {
    let sel = args[0] ?? kw.selection ?? 'all';
    sel = this.measureAsSelection(sel);
    const r = this.select(sel);
    if (!r.count && sel !== 'all') throw new PyErr(' Error: Selection has no atoms to zoom on.');
    this.requestView('zoom', { selection: sel, buffer: num(args[1] ?? kw.buffer, 0) });
    this.event('zoom', { selection: sel, via: ctx.via });
  },
  async center(args, kw, ctx) { const sel = this.measureAsSelection(args[0] ?? kw.selection ?? 'all'); this.select(sel); this.requestView('center', { selection: sel }); this.event('center', { selection: sel, via: ctx.via }); },
  async origin(args, kw, ctx) { this.event('origin', { via: ctx.via }); },
  async reset(args, kw, ctx) { this.requestView('reset'); this.event('reset', { via: ctx.via }); },
  async turn(args, kw, ctx) {
    const axis = unquote(args[0] ?? 'y').toLowerCase(), angle = num(args[1], 0);
    this.need(['x', 'y', 'z'].includes(axis), ' Error: the axis must be x, y or z.');
    this.requestView('turn', { axis, angle });
    this.event('turn', { axis, angle, via: ctx.via });
  },
  async move(args, kw, ctx) { this.requestView('move', { axis: unquote(args[0] ?? 'z'), distance: num(args[1], 0) }); this.event('move', { via: ctx.via }); },
  async rock(args, kw, ctx) { this.rocking = !this.rocking; this.emit('view'); this.event('rock', { on: this.rocking, via: ctx.via }); },
  async clip(args, kw, ctx) { this.event('clip', { via: ctx.via }); },

  async distance(args, kw, ctx) { await measureDistance.call(this, args, kw, ctx); },
  async angle(args, kw, ctx) { await measureAngles.call(this, 'angle', args, kw, ctx); },
  async dihedral(args, kw, ctx) { await measureAngles.call(this, 'dihedral', args, kw, ctx); },

  async get_distance(args, kw, ctx) {
    const a = this.oneAtom(args[0] ?? kw.atom1, 1), b = this.oneAtom(args[1] ?? kw.atom2, 2);
    const d = geom.dist(this.xyz(a), this.xyz(b));
    this.print(` cmd.get_distance: ${d.toFixed(3)} Angstroms.`);
    this.event('get_distance', { value: d, via: ctx.via });
  },
  async get_angle(args, kw, ctx) {
    const p = [0, 1, 2].map(k => this.xyz(this.oneAtom(args[k], k + 1)));
    const v = geom.angle(...p);
    this.print(` cmd.get_angle: ${v.toFixed(3)} degrees.`);
    this.event('get_angle', { value: v, via: ctx.via });
  },
  async get_dihedral(args, kw, ctx) {
    const p = [0, 1, 2, 3].map(k => this.xyz(this.oneAtom(args[k], k + 1)));
    const v = geom.dihedral(...p);
    this.print(` cmd.get_dihedral: ${v.toFixed(3)} degrees.`);
    this.event('get_dihedral', { value: v, via: ctx.via });
  },

  async count_atoms(args, kw, ctx) {
    const sel = args[0] ?? kw.selection ?? 'all';
    const r = this.select(sel);
    if (!quietOf(ctx) || ctx.via === 'menu') this.print(` count_atoms: ${r.count} atoms`);
    this.event('count_atoms', { selection: sel, count: r.count, via: ctx.via });
  },

  async label(args, kw, ctx) {
    const sel = args[0] ?? kw.selection ?? 'all';
    const expr = args.length > 1 ? args.slice(1).join(',') : (kw.expression ?? '');
    const r = this.select(sel);
    let n = 0;
    for (const [o, list] of this.byObject(r.world, r.mask)) for (const i of list) {
      if (!String(expr).trim()) { o.labels[i] = null; o.reps[i] &= ~BIT.labels; continue; }
      o.labels[i] = labelText(String(expr), o, i);
      o.reps[i] |= BIT.labels;
      n++;
    }
    if (String(expr).trim() && !quietOf(ctx)) this.print(` Label: labelled ${n} atoms.`);
    this.emit('look');
    this.event('label', { selection: sel, expression: expr, count: n, via: ctx.via });
  },

  async spectrum(args, kw, ctx) {
    const expr = unquote(args[0] ?? kw.expression ?? 'count').toLowerCase();
    const palette = unquote(args[1] ?? kw.palette ?? 'rainbow').toLowerCase();
    const sel = args[2] ?? kw.selection ?? 'all';
    const r = this.select(sel);
    let refs = this.refs(r.world, r.mask);
    const TEXT = { chain: 'chain', segi: 'segi', resn: 'resn', name: 'name', elem: 'elem', ss: 'ss', model: null };
    let values;
    if (expr in TEXT) {
      // PyMOL numbers each different value in the order it meets them
      this.print(' Spectrum: Expression is non-numeric, enumerating values');
      const seen = new Map();
      values = refs.map(ref => { const v = TEXT[expr] ? ref.obj.mol[TEXT[expr]][ref.i] : ref.obj.name; if (!seen.has(v)) seen.set(v, seen.size); return seen.get(v); });
    } else {
      this.need(['b', 'q', 'count', 'resi', 'index', 'id', 'rank', 'pc', 'vdw'].includes(expr) || expr === 'resv', ` Error: the practice PyMOL colors by b, q, count, resi, chain, segi, resn, name, elem or ss.`);
      values = refs.map((ref, k) => expr === 'b' ? ref.obj.mol.b[ref.i] : expr === 'q' ? ref.obj.mol.q[ref.i] : expr === 'resi' || expr === 'resv' ? ref.obj.mol.resv[ref.i] : expr === 'index' || expr === 'rank' ? ref.i + 1 : expr === 'id' ? ref.obj.mol.id[ref.i] : k + 1);
    }
    if (truthy(kw.byres) && expr === 'count') {
      const seen = new Map();
      for (let k = 0; k < refs.length; k++) { const key = refs[k].obj.name + ':' + refs[k].obj.mol.resIndex[refs[k].i]; if (!seen.has(key)) seen.set(key, seen.size + 1); values[k] = seen.get(key); }
    }
    let lo = kw.minimum !== undefined || args[3] !== undefined ? num(args[3] ?? kw.minimum, 0) : Math.min(...values);
    let hi = kw.maximum !== undefined || args[4] !== undefined ? num(args[4] ?? kw.maximum, 1) : Math.max(...values);
    if (!refs.length) { lo = 0; hi = 0; }
    const test = paletteColor(palette, 0);
    if (test === null) throw new PyErr(` Error: Unknown palette "${palette}".`);
    refs.forEach((ref, k) => {
      const t = hi > lo ? (values[k] - lo) / (hi - lo) : 0;
      ref.obj.color[ref.i] = paletteColor(palette, Math.max(0, Math.min(1, t)));
    });
    this.print(` Spectrum: range (${pad8(fmt5(lo))} to ${pad8(fmt5(hi))}).`);
    this.touch(); this.emit('look');
    this.event('spectrum', { expression: expr, palette, selection: sel, min: lo, max: hi, via: ctx.via });
  },

  async 'util.cbc'(args, kw, ctx) {
    const sel = args[0] ?? kw.selection ?? 'all';
    const r = this.select(sel);
    const chains = [];
    for (let g = 0; g < r.world.n; g++) if (r.mask[g] && !chains.includes(r.world.chain[g])) chains.push(r.world.chain[g]);
    chains.forEach((ch, k) => {
      for (let g = 0; g < r.world.n; g++) if (r.mask[g] && r.world.chain[g] === ch) { const ref = r.world.ref(g); ref.obj.color[ref.i] = cycleColor(k); }
      if (ctx.form === 'cmd') {
        let n = 0; for (let g = 0; g < r.world.n; g++) if (r.mask[g] && r.world.chain[g] === ch) n++;
        this.print(` util.cbc: color ${pymolData().colorCycle[k % pymolData().colorCycle.length]}, (chain ${ch})\n Executive: Colored ${n} atoms.`);
      }
    });
    this.touch(); this.emit('look');
    this.event('colorByChain', { selection: sel, chains: chains.length, via: ctx.via });
  },
  async 'util.cbss'(args, kw, ctx) {
    const sel = unquote(args[0] ?? 'all');
    const h = resolveColor(unquote(args[1] ?? 'red')).rgb, s = resolveColor(unquote(args[2] ?? 'yellow')).rgb, l = resolveColor(unquote(args[3] ?? 'green')).rgb;
    const r = this.select(sel);
    for (const ref of this.refs(r.world, r.mask)) { const ss = ref.obj.mol.ss[ref.i]; ref.obj.color[ref.i] = ss === 'H' ? h : ss === 'S' ? s : l; }
    this.touch(); this.emit('look');
    this.event('colorBySS', { selection: sel, via: ctx.via });
  },
  async 'util.color_objs'(args, kw, ctx) {
    const r = this.select(unquote(args[0] ?? 'all'));
    let k = 0;
    for (const o of this.molecules()) {
      const off = r.world.offset.get(o.name); if (off === undefined) continue;
      const c = autoColor(k++).rgb;
      for (let i = 0; i < o.mol.n; i++) if (r.mask[off + i] && o.mol.elem[i] === 'C') o.color[i] = c;
    }
    this.touch(); this.emit('look');
    this.event('colorObjects', { via: ctx.via });
  },
  async 'util.cnc'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, null); },
  async 'util.cba'(args, kw, ctx) {
    const c = resolveColor(args[0]);
    this.need(c, ' Error: Unknown color.');
    await colorAtomic.call(this, args[1] ?? 'all', ctx, c.rgb);
  },
  async 'util.label_chains'(args, kw, ctx) {
    const r = this.select(`bycalpha (${unquote(args[0] ?? 'all')})`);
    const seen = new Set();
    for (const ref of this.refs(r.world, r.mask)) { const k = ref.obj.name + ref.obj.mol.chain[ref.i]; if (seen.has(k)) continue; seen.add(k); ref.obj.labels[ref.i] = `chain ${ref.obj.mol.chain[ref.i]}`; ref.obj.reps[ref.i] |= BIT.labels; }
    this.emit('look');
    this.event('label', { selection: args[0], expression: 'chain', count: seen.size, via: ctx.via });
  },
  async 'util.cbag'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('carbon').rgb); },
  async 'util.cbac'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('cyan').rgb); },
  async 'util.cbam'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('lightmagenta').rgb); },
  async 'util.cbay'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('yellow').rgb); },
  async 'util.cbas'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('salmon').rgb); },
  async 'util.cbaw'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('hydrogen').rgb); },
  async 'util.cbab'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('slate').rgb); },
  async 'util.cbao'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('brightorange').rgb); },
  async 'util.cbap'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('purple').rgb); },
  async 'util.cbak'(args, kw, ctx) { await colorAtomic.call(this, args[0] ?? 'all', ctx, resolveColor('pink').rgb); },
  async 'util.chainbow'(args, kw, ctx) {
    const sel = args[0] ?? 'all';
    const r = this.select(sel);
    const byChain = new Map();
    for (const ref of this.refs(r.world, r.mask)) { const k = ref.obj.name + '/' + ref.obj.mol.chain[ref.i]; if (!byChain.has(k)) byChain.set(k, []); byChain.get(k).push(ref); }
    for (const list of byChain.values()) {
      const cas = list.filter(x => x.obj.mol.name[x.i] === 'CA');
      const res = new Map(cas.map((x, k) => [x.obj.mol.resIndex[x.i], k]));
      for (const x of list) { const k = res.get(x.obj.mol.resIndex[x.i]); if (k !== undefined) x.obj.color[x.i] = paletteColor('rainbow', cas.length > 1 ? k / (cas.length - 1) : 0); }
    }
    this.touch(); this.emit('look');
    this.event('chainbow', { selection: sel, via: ctx.via });
  },

  async dss(args, kw, ctx) {
    const sel = args[0] ?? 'all';
    const r = this.select(sel);
    for (const o of new Set(this.refs(r.world, r.mask).map(x => x.obj))) {
      const d = this.derived[o.file];
      if (d && d.atoms === o.mol.n) o.mol.ss = [...d.ss].map(c => (c === '-' ? '' : c));
    }
    this.touch(); this.emit('look');
    this.event('dss', { via: ctx.via });
  },

  async cartoon(args, kw, ctx) {
    const type = unquote(args[0] ?? kw.type ?? 'automatic').toLowerCase();
    const t = { auto: 'automatic', rect: 'rectangle', putty: 'putty' }[type] || type;
    this.need(CARTOON_TYPES.includes(t), ` Error: unknown cartoon type "${type}".`);
    const r = this.select(args[1] ?? kw.selection ?? 'all');
    for (const ref of this.refs(r.world, r.mask)) ref.obj.cartoon[ref.i] = t;
    this.emit('look');
    this.event('cartoon', { type: t, via: ctx.via });
  },

  async align(args, kw, ctx) { await doAlign.call(this, 'align', args, kw, ctx); },
  async super(args, kw, ctx) { await doAlign.call(this, 'super', args, kw, ctx); },
  async cealign(args, kw, ctx) { this.note(' This practice PyMOL does not have cealign. Use align or super here. Real PyMOL has all three.'); },

  async png(args, kw, ctx) {
    let file = unquote(args[0] ?? kw.filename ?? '');
    this.need(file, ' Error: give a file name, for example: png figure.png, width=1200, height=900, dpi=300, ray=1');
    if (!/\.png$/i.test(file)) file += '.png';
    const width = num(args[1] ?? kw.width, 0), height = num(args[2] ?? kw.height, 0), dpi = num(args[3] ?? kw.dpi, -1), ray = num(args[4] ?? kw.ray, 0);
    const w = width || 640, h = height || (width ? Math.round(width * 0.75) : 480);
    if (ray) this.print(` Ray: render time: 0.31 sec. = 11612.9 frames/hour (0.31 sec. accum.).`);
    const r = this.makeFile(file, 'png', null);
    this.pendingImage = { name: r.base, width: w, height: h, dpi, ray: !!ray, opaque: this.opaque() };
    this.print(` ScenePNG: wrote ${w}x${h} pixel image to file "${file}".`);
    this.emit('image');
    this.event('png', { file: r.base, width: w, height: h, dpi, ray: !!ray, opaque: this.opaque(), bg: this.bgRGB, via: ctx.via });
  },

  async ray(args, kw, ctx) {
    const w = num(args[0] ?? kw.width, 0), h = num(args[1] ?? kw.height, 0);
    this.print(` Ray: render time: 0.27 sec. = 13333.3 frames/hour (0.27 sec. accum.).`);
    this.rayed = true;
    this.emit('ray');
    this.event('ray', { width: w, height: h, via: ctx.via });
  },
  async draw(args, kw, ctx) { this.event('draw', { via: ctx.via }); },

  async save(args, kw, ctx) {
    const file = unquote(args[0] ?? kw.filename ?? '');
    this.need(file, ' Error: give a file name, for example: save binder.pdb, chain B');
    const sel = args[1] ?? kw.selection ?? '(all)';
    if (/\.pse$/i.test(file)) {
      this.makeFile(file, 'pse', '');
      this.print(` Save: wrote "${file}".`);
      this.note(' The practice PyMOL cannot write real session files. In real PyMOL a .pse keeps everything you see.');
    } else if (/\.pdb$/i.test(file)) {
      const r = this.select(sel);
      this.makeFile(file, 'pdb', writePDB(this.refs(r.world, r.mask)));
      this.print(` Save: wrote "${file}".`);
    } else if (/\.pml$/i.test(file)) {
      throw new PyErr(' Error: a .pml is a text file of commands. Write it with log_open, or in a text editor.');
    } else throw new PyErr(` Error: the practice PyMOL saves .pdb files (and .pse in name only).`);
    this.event('save', { file: this.resolveFile(file).base, via: ctx.via });
  },

  async get_view(args, kw, ctx) {
    const v = this.view || [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -100, 0, 0, 0, 80, 120, -20];
    const f = x => x.toFixed(9).padStart(14);
    this.print(`### cut below here and paste into script ###\nset_view (\\\n${[0, 3, 6, 9, 12, 15].map(k => `  ${f(v[k])},${f(v[k + 1])},${f(v[k + 2])}`).join(',\\\n')} )\n### cut above here and paste into script ###`);
    this.event('get_view', { via: ctx.via });
  },
  async set_view(args, kw, ctx) {
    const text = args.join(',').replace(/[()\\\s]/g, '');
    const v = text.split(',').filter(Boolean).map(Number);
    this.need(v.length === 18 && v.every(Number.isFinite), ' Error: set_view needs the 18 numbers that get_view prints.');
    this.requestView('set', { view: v });
    this.event('set_view', { via: ctx.via });
  },

  async scene(args, kw, ctx) {
    const key = unquote(args[0] ?? kw.key ?? 'auto');
    const action = unquote(args[1] ?? kw.action ?? 'recall').toLowerCase();
    if (action === 'store') {
      const name = key === 'new' || key === 'auto' ? String(this.scenes.size + 1).padStart(3, '0') : key;
      this.scenes.set(name, snapshot(this));
      this.print(` scene: scene stored as "${name}".`);
      this.event('scene', { key: name, action, via: ctx.via });
    } else if (action === 'recall') {
      const sc = this.scenes.get(key);
      if (!sc) throw new PyErr(` Error: scene "${key}" is not defined.`);
      restore(this, sc);
      this.event('scene', { key, action, via: ctx.via });
    } else if (action === 'delete' || action === 'clear') { this.scenes.delete(key); this.event('scene', { key, action, via: ctx.via }); }
    else throw new PyErr(` Error: scene actions here are store, recall and delete.`);
  },

  async help(args, kw, ctx) {
    const topic = unquote(args[0] ?? '');
    const H = pymolData()?.help || {};
    if (!topic) this.print(`\n        PyMOL commands you can use in this practice copy (type help and a command name for more):\n${Object.keys(COMMANDS).filter(c => !c.includes('.')).sort().join('  ')}\n`);
    else if (H[topic] || H[ALIASES[topic]]) this.print(H[topic] || H[ALIASES[topic]]);
    else this.error(` Error: no help for "${topic}" in this practice copy.`);
    this.event('help', { topic, via: ctx.via });
  },

  async iterate(args, kw, ctx) {
    const sel = args[0] ?? '';
    const expr = args.slice(1).join(',').trim();
    const r = this.select(sel);
    const m = /^print\s*\((.*)\)\s*$/s.exec(expr);
    if (!m) { this.note(' The practice PyMOL can run iterate with print(...), for example: iterate name CA and resi 50, print(resn, resi, b)'); return; }
    const parts = splitTop(m[1], ',').map(x => x.trim());
    let n = 0;
    for (const ref of this.refs(r.world, r.mask)) {
      if (n < 500) this.print(parts.map(p => pyProp(p, ref.obj, ref.i)).join(' '));
      n++;
    }
    if (n > 500) this.note(` (${n - 500} more lines not shown in the practice copy)`);
    this.print(` Iterate: iterated over ${n} atoms.`);
    this.event('iterate', { count: n, via: ctx.via });
  },

  async pwd(args, kw, ctx) { this.print(this.cwd); this.event('pwd', { via: ctx.via }); },
  async cd(args, kw, ctx) {
    const target = unquote(args[0] ?? '~');
    const r = this.resolveFile(target);
    const known = [HOME, '/Users/student', '/Users/student/MIP662', '/Users', '/'];
    if (!known.includes(r.full)) throw new PyErr(` Error: cannot find folder "${target}". In this practice copy the course files are in ${HOME}.`);
    this.cwd = r.full;
    this.event('cd', { dir: r.full, via: ctx.via });
  },
  async ls(args, kw, ctx) {
    let names;
    if (this.cwd === HOME) names = [...this.files.keys(), ...this.made.filter(m => m.dir === HOME).map(m => m.name)];
    else if (this.cwd === '/Users/student/MIP662') names = ['pymol/'];
    else if (this.cwd === '/Users/student') names = ['MIP662/'];
    else names = ['student/'];
    names = [...new Set(names)].sort();
    const width = Math.max(...names.map(n => n.length)) + 3;
    for (let k = 0; k < names.length; k += 2) this.print('  ' + names[k].padEnd(width) + (names[k + 1] || ''));
    this.event('ls', { via: ctx.via });
  },

  async log_open(args, kw, ctx) {
    const file = unquote(args[0] ?? 'log.pml');
    this.log = { name: this.resolveFile(file).base, lines: [] };
    this.makeFile(file, 'pml', '');
    this.event('log_open', { file: this.log.name, via: ctx.via });
  },
  async log_close(args, kw, ctx) {
    if (!this.log) return;
    this.makeFile(this.log.name, 'pml', this.log.lines.join('\n') + '\n');
    this.event('log_close', { file: this.log.name, lines: this.log.lines.length, via: ctx.via });
    this.log = null;
  },

  async '@'(args, kw, ctx) { await runScript.call(this, args[0], ctx); },
  async run(args, kw, ctx) {
    const f = unquote(args[0] ?? '');
    if (/\.pml$/i.test(f)) return runScript.call(this, f, ctx);
    if (!this.fileExists(f)) throw new PyErr(`pymol.CmdException:  Error: failed to open file "${f}"`);
    this.note(' The practice PyMOL cannot run Python scripts. Real PyMOL runs .py files with run.');
  },

  async reinitialize(args, kw, ctx) {
    this.objects.clear(); this.order = []; this.selections.clear(); this.selEnabled.clear();
    this.objSettings.clear(); this.resetSettings(); this.scenes.clear(); this.loadCount = 0; this.measureCount = 0; this.wizard = null; this.seqView = false;
    this.touch(); this.emit('objects'); this.emit('look'); this.emit('wizard');
    this.event('reinitialize', { via: ctx.via });
  },

  async wizard(args, kw, ctx) {
    const name = unquote(args[0] ?? '').toLowerCase();
    if (name === 'renaming') {
      this.renaming = unquote(args[1] ?? '');
      this.emit('rename', { name: this.renaming });
      this.event('wizard', { name, via: ctx.via });
      return;
    }
    if (name === 'measurement') {
      for (const n of this.selEnabled.keys()) this.selEnabled.set(n, false);
      this.wizard = { type: 'measurement', mode: this.wizardMode || 'pairs', objectMode: this.wizardObjectMode || 'append', picks: [], last: null, mouseMode: this.settings.mouse_selection_mode };
      this.settings.mouse_selection_mode = '0';
      this.emit('wizard');
      this.event('wizard', { name, via: ctx.via });
    } else if (!name) { COMMANDS.set_wizard.call(this, [], {}, ctx); }
    else this.note(` The practice PyMOL has only the Measurement wizard. Real PyMOL also has the ${name} wizard.`);
  },
  async set_wizard(args, kw, ctx) {
    if (this.wizard) { this.wizardMode = this.wizard.mode; this.wizardObjectMode = this.wizard.objectMode; }
    if (this.wizard?.mouseMode !== undefined) this.settings.mouse_selection_mode = this.wizard.mouseMode;
    this.wizard = null;
    for (const n of ['pk1', 'pk2', 'pk3', 'pk4']) this.selections.delete(n);
    this.emit('wizard'); this.emit('look');
    this.event('wizardDone', { via: ctx.via });
  },
  async 'wizard.set_mode'(args, kw, ctx) { if (this.wizard) { this.wizard.mode = unquote(args[0]); this.wizard.picks = []; this.emit('wizard'); this.event('wizardMode', { mode: this.wizard.mode, via: ctx.via }); } },
  async 'wizard.set_object_mode'(args, kw, ctx) { if (this.wizard) { this.wizard.objectMode = unquote(args[0]); this.emit('wizard'); } },
  async 'wizard.delete_last'(args, kw, ctx) {
    if (this.wizard?.last && this.objects.has(this.wizard.last)) { this.removeObject(this.wizard.last); this.emit('objects'); }
    this.event('deleteMeasurement', { via: ctx.via });
  },
  async 'wizard.delete_all'(args, kw, ctx) {
    for (const n of [...this.order]) if (/^measure\d+$/.test(n)) this.removeObject(n);
    this.measureCount = 0;
    this.emit('objects');
    this.event('deleteMeasurement', { all: true, via: ctx.via });
  },
  async unpick(args, kw, ctx) { if (this.wizard) this.wizard.picks = []; this.emit('look'); },

  async mset(args, kw, ctx) { this.movie = { frames: 60 }; this.event('mset', { via: ctx.via }); },
  async mplay(args, kw, ctx) { this.rocking = true; this.emit('view'); this.event('mplay', { via: ctx.via }); },
  async mstop(args, kw, ctx) { this.rocking = false; this.emit('view'); this.event('mstop', { via: ctx.via }); },

  async set_color(args, kw, ctx) {
    const name = unquote(args[0] ?? '');
    const v = String(args.slice(1).join(',')).replace(/[[\]\s]/g, '').split(',').map(Number);
    this.need(name && v.length === 3 && v.every(Number.isFinite), ' Error: set_color needs a name and [red, green, blue] from 0 to 1, for example: set_color csugreen, [0.12, 0.30, 0.17]');
    const P = pymolData();
    P.colors[name.toLowerCase()] = [-10 - Object.keys(P.colors).length, ...v.map(x => (x > 1 ? x / 255 : x))];
    this.event('set_color', { name, via: ctx.via });
  },

  async h_add(args, kw, ctx) { this.note(' The practice PyMOL does not add hydrogens. Real PyMOL does, with h_add.'); },
  async sort(args, kw, ctx) {},
  async rebuild(args, kw, ctx) { this.emit('look'); },
  async refresh(args, kw, ctx) { this.emit('look'); },
  async feedback(args, kw, ctx) {},
  async 'preset.simple'(args, kw, ctx) { await presetSimple.call(this, args[0] ?? 'all', ctx); },
  async 'preset.default'(args, kw, ctx) {
    const r = this.select(args[0] ?? 'all');
    for (const o of new Set(this.refs(r.world, r.mask).map(x => x.obj))) { const k = this.loadCount; this.loadCount = this.molecules().indexOf(o); this.defaultLook(o); this.loadCount = k; }
    this.touch(); this.emit('look');
    this.event('preset', { name: 'default', via: ctx.via });
  },
  async 'preset.ball_and_stick'(args, kw, ctx) {
    const r = this.select(args[0] ?? 'all');
    for (const ref of this.refs(r.world, r.mask)) ref.obj.reps[ref.i] = BIT.sticks | BIT.spheres;
    this.ballAndStick = true;
    this.emit('look');
    this.event('preset', { name: 'ball_and_stick', via: ctx.via });
  },
  async 'preset.b_factor_putty'(args, kw, ctx) {
    const sel = args[0] ?? 'all';
    const r = this.select(`(name CA+P) and (${sel})`);
    for (const ref of this.refs(r.world, r.mask)) { ref.obj.reps[ref.i] |= BIT.cartoon; ref.obj.cartoon[ref.i] = 'putty'; }
    await COMMANDS.spectrum.call(this, ['b', 'rainbow', `(name CA+P) and (${sel})`], {}, { ...ctx, quiet: 1 });
    this.event('preset', { name: 'b_factor_putty', via: ctx.via });
  },
  async 'preset.classified'(args, kw, ctx) { await COMMANDS['preset.default'].call(this, args, kw, ctx); },
  async 'util.mass_align'(args, kw, ctx) { this.note(' The practice PyMOL aligns one object at a time. Use align > to molecule.'); },
  async 'util.interchain_distances'(args, kw, ctx) {
    const name = unquote(args[0]), sel = unquote(args[1]);
    const r = this.select(sel);
    const chains = [...new Set(this.refs(r.world, r.mask).map(x => x.obj.mol.chain[x.i]))];
    const mode = num(kw.mode, 0);
    await measureDistance.call(this, [name, 'none', 'none'], { reset: '1' }, { ...ctx, quiet: 1, silent: true });
    for (let a = 0; a < chains.length; a++) for (let b = a + 1; b < chains.length; b++) {
      await measureDistance.call(this, [name, `(${sel}) & chain "${chains[a]}"`, `(${sel}) & chain "${chains[b]}"`], { mode: String(mode), cutoff: kw.cutoff !== undefined ? String(kw.cutoff) : undefined }, { ...ctx, quiet: 1, append: true });
    }
  }
};

// commands that print only when typed (the menus call them quietly)
function quietOf(ctx) { return ctx.quiet === 1 || ctx.quiet === '1'; }
const pad8 = s => s.padStart(8);

const KNOWN_SETTINGS = new Set(['ray_opaque_background', 'cartoon_transparency', 'transparency', 'stick_transparency', 'sphere_transparency', 'label_size', 'label_color', 'stick_radius', 'sphere_scale', 'seq_view', 'dash_color', 'cartoon_color', 'surface_color', 'antialias', 'ray_trace_mode', 'ray_shadows', 'orthoscopic', 'depth_cue', 'mouse_selection_mode']);

function normSetting(def, value) {
  const v = String(value).trim();
  if (def === 'on' || def === 'off') return truthy(v) ? 'on' : (['0', 'off', 'false', 'no'].includes(v.toLowerCase()) ? 'off' : v);
  if (/^-?\d+\.\d{5}$/.test(String(def)) && /^-?[\d.]+(e-?\d+)?$/.test(v)) return fmt5(Number(v));
  if (/^-?\d+$/.test(String(def)) && /^-?[\d.]+$/.test(v)) return String(Math.round(Number(v)));
  return v;
}
const showSetting = v => String(v);

function toggle(name, on, ctx) {
  const n = unquote(name);
  if (n === 'all' || n === '*') { for (const o of this.objects.values()) o.enabled = on; }
  else if (this.objects.has(n)) this.objects.get(n).enabled = on;
  else if (this.selections.has(n)) this.selEnabled.set(n, on);
  else return;
  this.touch(); this.emit('objects'); this.emit('look');
  this.event(on ? 'enable' : 'disable', { name: n, via: ctx.via });
}

function repCommand(kind, args, kw, ctx) {
  let rep = unquote(args[0] ?? kw.representation ?? '').toLowerCase();
  let sel = args.length > 1 ? args.slice(1).join(',') : (kw.selection ?? 'all');
  if (!rep) { if (kind === 'show') rep = 'lines'; else rep = 'everything'; }
  rep = REP_ALIAS[rep] || rep;
  // "show resi 50" style: the first word is not a representation, so it is the selection
  if (['angles', 'dihedrals'].includes(rep)) rep = 'dashes';
  if (rep !== 'everything' && rep !== 'dashes' && !BIT[rep]) {
    if (args.length === 1) { sel = args[0]; rep = kind === 'show' ? 'lines' : 'everything'; }
    else throw new PyErr(` Error: unknown representation "${args[0]}".`);
  }
  // measurement objects named directly: dashes and labels
  const objName = unquote(sel);
  const mo = this.objects.get(objName);
  if (mo && mo.type !== 'molecule') {
    if (rep === 'dashes' || rep === 'everything') mo.showDashes = kind !== 'hide';
    if (rep === 'labels' || rep === 'everything') mo.showLabels = kind !== 'hide';
    this.emit('look');
    this.event(kind, { rep, selection: sel, count: 0, via: ctx.via });
    return;
  }
  if (rep === 'dashes') return;
  const r = this.select(sel);
  const bit = rep === 'everything' ? 0xffff : BIT[rep];
  for (const [o, list] of this.byObject(r.world, r.mask)) for (const i of list) {
    if (kind === 'show') o.reps[i] |= bit;
    else if (kind === 'hide') o.reps[i] &= ~bit;
    else o.reps[i] = bit;
  }
  if (rep === 'everything' && kind === 'hide') for (const o of this.objects.values()) if (o.type !== 'molecule' && (sel === 'all' || unquote(sel) === '(all)')) { o.showDashes = false; o.showLabels = false; }
  this.touch(); this.emit('look');
  this.event(kind, { rep, selection: sel, count: r.count, via: ctx.via });
}

function colorAtomic(sel, ctx, carbonColor = undefined) {
  const r = this.select(sel);
  let n = 0;
  for (const ref of this.refs(r.world, r.mask)) {
    const e = ref.obj.mol.elem[ref.i];
    if (e === 'C') { if (carbonColor) { ref.obj.color[ref.i] = carbonColor; n++; } continue; }
    ref.obj.color[ref.i] = elementColor(e); n++;
  }
  if (!quietOf(ctx) && ctx.form === 'cmd') this.print(` Executive: Colored ${n} atoms.`);
  this.touch(); this.emit('look');
  this.event('colorAtomic', { selection: sel, via: ctx.via });
}

function colorMeasurements(sel, rgb) {
  const name = unquote(sel);
  let n = 0;
  for (const o of this.objects.values()) if (o.type !== 'molecule' && (o.name === name || name === 'all' || name === '(all)')) { o.color = rgb; n++; }
  return n;
}

async function copyOut(args, kw, ctx, extract) {
  const name = this.validName(args[0] === null || args[0] === undefined ? (kw.name ?? nextName(this, 'obj')) : args[0]);
  const r = this.select(args[1] ?? kw.selection ?? 'all');
  const refs = this.refs(r.world, r.mask);
  this.need(refs.length, ' Error: the selection has no atoms.');
  const src = refs[0].obj;
  const fromOne = refs.every(x => x.obj === src);
  this.need(fromOne, ' Error: the practice PyMOL copies atoms from one object at a time.');
  const idx = refs.map(x => x.i);
  const mol = subMolecule(src.mol, idx);
  const o = { type: 'molecule', name, mol, file: null, enabled: true, reps: Uint16Array.from(idx, i => src.reps[i]), color: Uint32Array.from(idx, i => src.color[i]), labels: idx.map(i => src.labels[i]), cartoon: idx.map(i => src.cartoon[i]) };
  if (!extract) this.print(` Selector: found ${idx.length} atoms.`);
  this.addObject(o);
  if (extract) { const keep = new Set(idx); replaceAtoms.call(this, src, i => !keep.has(i)); }
  if (!extract) this.print(` Executive: object "${name}" created.`);
  this.event(extract ? 'extract' : 'create', { name, count: idx.length, via: ctx.via });
}

function subMolecule(m, idx) {
  const map = new Map(idx.map((i, k) => [i, k]));
  const sub = Object.create(Object.getPrototypeOf(m));
  const pick = arr => (Array.isArray(arr) ? idx.map(i => arr[i]) : arr.constructor.from(idx, i => arr[i]));
  sub.n = idx.length;
  for (const k of ['name', 'resn', 'resi', 'resv', 'chain', 'segi', 'alt', 'elem', 'b', 'q', 'id', 'hetatm', 'polymer', 'bb', 'ss', 'donor', 'acceptor']) sub[k] = pick(m[k]);
  sub.coords = new Float32Array(3 * idx.length);
  idx.forEach((i, k) => { sub.coords[3 * k] = m.coords[3 * i]; sub.coords[3 * k + 1] = m.coords[3 * i + 1]; sub.coords[3 * k + 2] = m.coords[3 * i + 2]; });
  sub.adj = idx.map(i => m.adj[i].filter(j => map.has(j)).map(j => map.get(j)));
  sub.resIndex = new Int32Array(idx.length);
  sub.residues = [];
  for (let k = 0; k < idx.length; k++) {
    if (k === 0 || m.resIndex[idx[k]] !== m.resIndex[idx[k - 1]]) sub.residues.push([k, k + 1]); else sub.residues[sub.residues.length - 1][1] = k + 1;
    sub.resIndex[k] = sub.residues.length - 1;
  }
  sub.polarPairs = null;
  if (m.polarPairs) {
    const pp = [];
    for (let k = 0; k < m.polarPairs.length; k += 2) { const a = map.get(m.polarPairs[k]), b = map.get(m.polarPairs[k + 1]); if (a !== undefined && b !== undefined) pp.push(a, b); }
    sub.polarPairs = pp;
  }
  sub.fromPyMOL = m.fromPyMOL;
  sub.originalCoords = sub.coords.slice();
  return sub;
}

function replaceAtoms(o, keepFn) {
  const idx = [];
  for (let i = 0; i < o.mol.n; i++) if (keepFn(i)) idx.push(i);
  const map = new Map(idx.map((i, k) => [i, k]));
  o.mol = subMolecule(o.mol, idx);
  o.reps = Uint16Array.from(idx, i => o.reps[i]);
  o.color = Uint32Array.from(idx, i => o.color[i]);
  o.labels = idx.map(i => o.labels[i]);
  o.cartoon = idx.map(i => o.cartoon[i]);
  for (const sel of this.selections.values()) if (sel.has(o.name)) sel.set(o.name, new Set([...sel.get(o.name)].filter(i => map.has(i)).map(i => map.get(i))));
  for (const m of this.objects.values()) if (m.type !== 'molecule') m.items = m.items.filter(it => it.atoms.every(a => a.obj !== o || map.has(a.i))).map(it => ({ ...it, atoms: it.atoms.map(a => (a.obj === o ? { obj: o, i: map.get(a.i) } : a)) }));
}

// ------------------------------------------------------------------ measurements
function nextName(s, prefix) {
  let k = 1;
  while (s.objects.has(`${prefix}${String(k).padStart(2, '0')}`)) k++;
  return `${prefix}${String(k).padStart(2, '0')}`;
}

function measurementObject(name, kind, items, ctx, append) {
  const old = this.objects.get(name);
  if (old && old.type === kind && append) { old.items.push(...items); this.touch(); this.emit('objects'); return old; }
  const o = { type: kind, name, items, enabled: true, color: kind === 'distance' ? 0xffff00 : kind === 'angle' ? 0x33ff33 : 0x00ffff, showDashes: true, showLabels: kind !== 'distance' || !ctx.noLabels };
  this.addObject(o);
  return o;
}

async function measureDistance(args, kw, ctx) {
  let name = args[0] !== undefined && args.length !== 2 ? unquote(args[0]) : '';
  let s1, s2;
  if (args.length === 2) { s1 = args[0]; s2 = args[1]; }
  else { s1 = args[1] ?? kw.selection1 ?? '(pk1)'; s2 = args[2] ?? kw.selection2 ?? '(pk2)'; }
  if (kw.name) name = unquote(kw.name);
  if (!name) name = nextName(this, 'dist');
  name = this.validName(name);
  if (unquote(String(s2)) === 'same') s2 = s1;
  const mode = num(args[4] ?? kw.mode, 0);
  // the wording of these follows `help distance`, which this practice PyMOL ships verbatim
  if (![0, 1, 2].includes(mode)) { this.note(` This practice PyMOL finds all distances (mode=0), bond distances (mode=1) and polar contacts (mode=2). Real PyMOL also finds ${({ 3: 'distances that honour the distance_exclusion setting', 4: 'distances between centroids', 5: 'pi-pi and pi-cation interactions', 6: 'pi-pi interactions', 7: 'pi-cation interactions', 8: 'contacts by the ratio of the distance to the sum of the vdW radii' })[mode] || 'other kinds of contact'} with mode=${mode}.`); return; }
  let cutoff = num(args[3] ?? kw.cutoff, -1);
  if (cutoff < 0) cutoff = mode === 2 ? num(this.settings.h_bond_cutoff_center, 3.6) : 1000;
  const a = this.select(s1), b = this.select(s2);
  const w = a.world;
  const items = [];
  const seen = new Set();
  const A = this.refs(w, a.mask), B = this.refs(w, b.mask);
  if (mode === 2) {
    // polar contacts: PyMOL's own list for course files, a plain N/O distance rule otherwise
    const inA = new Set(), inB = new Set();
    for (let g = 0; g < w.n; g++) { if (a.mask[g]) inA.add(g); if (b.mask[g]) inB.add(g); }
    for (const o of w.objs) {
      const off = w.offset.get(o.name);
      if (o.mol.polarPairs) {
        const pp = o.mol.polarPairs;
        for (let k = 0; k < pp.length; k += 2) {
          const x = off + pp[k], y = off + pp[k + 1];
          if ((inA.has(x) && inB.has(y)) || (inA.has(y) && inB.has(x))) {
            const key = `${o.name}:${pp[k]}:${pp[k + 1]}`;
            if (seen.has(key)) continue;
            const pa = { obj: o, i: pp[k] }, pb = { obj: o, i: pp[k + 1] };
            const d = geom.dist(this.xyz(pa), this.xyz(pb));
            if (d <= cutoff + 1e-6) { seen.add(key); items.push({ atoms: [pa, pb], value: d }); }
          }
        }
      }
    }
    // pairs between different objects, or objects without PyMOL's table
    const tableObjs = new Set(w.objs.filter(o => o.mol.polarPairs).map(o => o.name));
    for (const p of A) for (const q of B) {
      if (p.obj === q.obj && tableObjs.has(p.obj.name)) continue;
      if (p.obj === q.obj && p.i === q.i) continue;
      const pd = p.obj.mol.donor[p.i] && q.obj.mol.acceptor[q.i], qd = q.obj.mol.donor[q.i] && p.obj.mol.acceptor[p.i];
      if (!pd && !qd) continue;
      if (p.obj === q.obj && (p.obj.mol.adj[p.i].includes(q.i) || p.obj.mol.resIndex[p.i] === q.obj.mol.resIndex[q.i])) continue;
      const d = geom.dist(this.xyz(p), this.xyz(q));
      const key = [p.obj.name, p.i, q.obj.name, q.i].join(':'), rkey = [q.obj.name, q.i, p.obj.name, p.i].join(':');
      if (d <= Math.min(cutoff, 3.2) && !seen.has(key) && !seen.has(rkey)) { seen.add(key); items.push({ atoms: [p, q], value: d }); }
    }
  } else {
    // Each item becomes a dashed cylinder and a label in the 3D view, so an unbounded mode=0
    // over a whole protein would lock the page up. The old cap broke only the inner loop, so
    // it never actually stopped. Stop for real and say so, rather than freezing.
    const LIMIT = 300; // measured: each item is a dashed cylinder and a label, about 2ms to draw
    let capped = false;
    for (const p of A) {
      for (const q of B) {
        if (p.obj === q.obj && p.i === q.i) continue;
        // mode 1 is PyMOL's "only bond distances": just the pairs that are actually bonded
        if (mode === 1 && !(p.obj === q.obj && p.obj.mol.adj[p.i].includes(q.i))) continue;
        const key = [p.obj.name, p.i, q.obj.name, q.i].join(':'), rkey = [q.obj.name, q.i, p.obj.name, p.i].join(':');
        if (seen.has(rkey) || seen.has(key)) continue;
        const d = geom.dist(this.xyz(p), this.xyz(q));
        if (d <= cutoff) { seen.add(key); items.push({ atoms: [p, q], value: d }); }
        if (items.length >= LIMIT) { capped = true; break; }
      }
      if (capped) break;
    }
    if (capped) this.note(` Stopping at ${LIMIT} distances. Give a cutoff or a smaller selection, for example distance d, resi 61, 3evg, 4.`);
  }
  const append = ctx.append || (kw.reset !== undefined && !truthy(kw.reset) && this.objects.has(name));
  const o = measurementObject.call(this, name, 'distance', items, { ...ctx, noLabels: num(kw.label, 1) === 0 }, append);
  if (mode === 2) o.mode = 2;
  if (num(kw.label, 1) === 0) o.showLabels = false;
  o.made = { s1, s2, mode };
  if (!ctx.silent && (!quietOf(ctx) || ctx.form === 'cmd') && !append) this.print(` Executive: object "${name}" created.`);
  const mean = items.length ? items.reduce((s, x) => s + x.value, 0) / items.length : 0;
  this.event('distance', { name, mode, count: items.length, mean, s1, s2, via: ctx.via });
  return o;
}

async function measureAngles(kind, args, kw, ctx) {
  const k = kind === 'angle' ? 3 : 4;
  let name = args.length > k ? unquote(args[0]) : '';
  const sels = args.length > k ? args.slice(1, k + 1) : args.slice(0, k);
  if (!name) name = nextName(this, kind === 'angle' ? 'angle' : 'dihedral');
  name = this.validName(name);
  this.need(sels.length === k, ` Error: ${kind} needs ${k} atoms, for example: ${kind} ${kind === 'angle' ? 'a1, resi 50 and name N, resi 50 and name CA, resi 50 and name C' : 'phi50, resi 49 and name C, resi 50 and name N, resi 50 and name CA, resi 50 and name C'}`);
  const refs = sels.map((s, j) => {
    const r = this.select(s);
    this.need(r.count >= 1, ` Error: Selection ${j + 1} contains no atoms.`);
    return this.refs(r.world, r.mask)[0];
  });
  const p = refs.map(r => this.xyz(r));
  const value = kind === 'angle' ? geom.angle(...p) : geom.dihedral(...p);
  measurementObject.call(this, name, kind, [{ atoms: refs, value }], ctx, false);
  if (!quietOf(ctx) || ctx.form === 'cmd') this.print(` Executive: object "${name}" created.`);
  this.event(kind, { name, value, atoms: refs.map(r => `${r.obj.name}:${r.i}`), via: ctx.via });
}

// a click in the Measurement wizard
export function wizardPick(s, ref) {
  const wz = s.wizard;
  if (!wz) return;
  const need = { pairs: 2, angle: 3, dihed: 4, hbond: 2 }[wz.mode] || 2;
  wz.picks.push(ref);
  s.emit('look'); s.emit('wizard');
  if (wz.picks.length < need) return;
  const picks = wz.picks.splice(0);
  const sel = r => `(${r.obj.name} and index ${r.i + 1})`;
  let name;
  if (wz.objectMode === 'append' || !wz.last || !s.objects.has(wz.last)) { s.measureCount++; name = `measure${String(s.measureCount).padStart(2, '0')}`; while (s.objects.has(name) && wz.objectMode === 'append') { s.measureCount++; name = `measure${String(s.measureCount).padStart(2, '0')}`; } }
  else name = wz.last;
  const kind = wz.mode === 'angle' ? 'angle' : wz.mode === 'dihed' ? 'dihedral' : 'distance';
  const existing = s.objects.get(name);
  const merge = wz.objectMode === 'merge' && existing && existing.type === kind;
  const p = picks.map(r => s.xyz(r));
  const value = kind === 'angle' ? geom.angle(...p) : kind === 'dihedral' ? geom.dihedral(...p) : geom.dist(p[0], p[1]);
  if (kind === 'distance' && wz.mode === 'hbond') {
    measureDistance.call(s, [name, sel(picks[0]), sel(picks[1])], { mode: '2' }, { via: 'menu', quiet: 1, form: 'py', append: merge });
  } else if (merge) { existing.items.push({ atoms: picks, value }); s.touch(); s.emit('objects'); }
  else measurementObject.call(s, name, kind, [{ atoms: picks, value }], {}, false);
  wz.last = name;
  s.log && s.log.lines.push(`cmd.${kind === 'distance' ? 'distance' : kind}("${name}", ${picks.map(r => `"${sel(r)}"`).join(', ')})`);
  s.event(kind, { name, value, atoms: picks.map(r => `${r.obj.name}:${r.i}`), via: 'wizard' });
  s.emit('look'); s.emit('wizard');
}

// ------------------------------------------------------------------ align and super
async function doAlign(kind, args, kw, ctx) {
  const ms = args[0] ?? kw.mobile, ts = args[1] ?? kw.target;
  this.need(ms && ts, ` Error: ${kind} needs two selections, for example: ${kind} il15_design24_af2, il15_design24`);
  const m = this.select(ms), t = this.select(ts);
  this.need(m.count && t.count, ' Error: one of the selections has no atoms.');
  const mobRefs = this.refs(m.world, m.mask), tarRefs = this.refs(t.world, t.mask);
  const mobObj = mobRefs[0].obj, tarObj = tarRefs[0].obj;
  this.need(mobRefs.every(x => x.obj === mobObj) && tarRefs.every(x => x.obj === tarObj), ' Error: the practice PyMOL aligns one object onto another.');
  this.need(mobObj !== tarObj, ' Error: the two selections are in the same object.');
  const cycles = num(args[3] ?? kw.cycles, 5), cutoff = num(args[2] ?? kw.cutoff, 2.0);
  // real PyMOL's result for the course files, recorded by tools/make_reference.py
  const sig = refs => refs.map(x => x.i).join(',');
  const intact = mobObj.mol.n === mobObj.loadN && tarObj.mol.n === tarObj.loadN;
  const rec = intact && this.aligns.find(a => a.kind === kind && a.mobileFile === mobObj.file && a.targetFile === tarObj.file && a.mobile === compress(sig(mobRefs)) && a.target === compress(sig(tarRefs)) && a.cycles === cycles && a.cutoff === cutoff);
  let pairs, lines, rms, natoms;
  if (rec) {
    const pm = expand(rec.pairsMobile), pt = expand(rec.pairsTarget);
    pairs = pm.map((x, k) => [x, pt[k]]); lines = rec.lines; rms = rec.rmsd; natoms = rec.n;
  } else {
    // our own version: residues matched in order by sequence, atoms by name, then PyMOL's outlier cycles
    const res = ownAlign(mobRefs, tarRefs);
    if (!res.pairs.length) throw new PyErr(' Executive: Error -- no atoms left after refinement!');
    lines = [` ExecutiveAlign: ${res.pairs.length} atoms aligned.`];
    let P = res.pairs;
    let fit = kabsch(P.map(p => this.xyz({ obj: mobObj, i: p[0] })), P.map(p => this.xyz({ obj: tarObj, i: p[1] })));
    for (let c = 1; c <= cycles; c++) {
      const keep = P.filter(p => geom.dist(applyTTT(fit.ttt, this.xyz({ obj: mobObj, i: p[0] })), this.xyz({ obj: tarObj, i: p[1] })) / fit.rms <= cutoff);
      if (keep.length === P.length) break;
      lines.push(` ExecutiveRMS: ${P.length - keep.length} atoms rejected during cycle ${c} (RMSD=${fit.rms.toFixed(2)}).`);
      P = keep;
      fit = kabsch(P.map(p => this.xyz({ obj: mobObj, i: p[0] })), P.map(p => this.xyz({ obj: tarObj, i: p[1] })));
    }
    pairs = P; rms = fit.rms; natoms = P.length;
    lines.push(` Executive: RMSD = ${rms.toFixed(3).padStart(8)} (${natoms} to ${natoms} atoms)`);
    lines.push(' (Practice PyMOL: this pairing is our own estimate. Real PyMOL may pick slightly different atoms.)');
  }
  const fit = kabsch(pairs.map(p => this.xyz({ obj: mobObj, i: p[0] })), pairs.map(p => this.xyz({ obj: tarObj, i: p[1] })));
  const c = mobObj.mol.coords;
  for (let i = 0; i < mobObj.mol.n; i++) { const v = applyTTT(fit.ttt, [c[3 * i], c[3 * i + 1], c[3 * i + 2]]); c[3 * i] = v[0]; c[3 * i + 1] = v[1]; c[3 * i + 2] = v[2]; }
  for (const o of this.objects.values()) if (o.type !== 'molecule' && o.type !== 'alignment') for (const it of o.items) if (it.atoms.some(a => a.obj === mobObj)) {
    const p = it.atoms.map(a => this.xyz(a));
    it.value = o.type === 'distance' ? geom.dist(p[0], p[1]) : o.type === 'angle' ? geom.angle(...p) : geom.dihedral(...p);
  }
  const alnName = kw.object ? this.validName(unquote(kw.object)) : null;
  if (alnName) {
    this.objects.delete(alnName); this.order = this.order.filter(n => n !== alnName);
    this.addObject({ type: 'alignment', name: alnName, enabled: true, items: pairs.map(p => ({ atoms: [{ obj: mobObj, i: p[0] }, { obj: tarObj, i: p[1] }] })), color: 0xffff00 });
    lines = [...lines, ` Executive: object "${alnName}" created.`];
  }
  if (!quietOf(ctx) || ctx.via === 'menu') for (const l of lines) this.print(l);
  this.touch(); this.emit('coords'); this.emit('look');
  this.event(kind, { mobile: mobObj.name, target: tarObj.name, mobileFile: mobObj.file, targetFile: tarObj.file, rmsd: rms, atoms: natoms, recorded: !!rec, via: ctx.via });
}

export function expand(text) {
  const out = [];
  for (const part of String(text).split(',')) { if (!part) continue; const [a, b] = part.split('-').map(Number); if (b === undefined) out.push(a); else for (let x = a; x <= b; x++) out.push(x); }
  return out;
}

export function compress(list) {
  // "0,1,2,3,7" -> "0-3,7"
  const a = String(list).split(',').filter(Boolean).map(Number);
  const out = [];
  for (let k = 0; k < a.length;) { let j = k; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > k ? `${a[k]}-${a[j]}` : `${a[k]}`); k = j + 1; }
  return out.join(',');
}

function ownAlign(mob, tar) {
  // residues in order, matched one to one while the residue names agree (a gapless walk)
  const resList = refs => { const out = []; let last = null; for (const r of refs) { const k = r.obj.mol.resIndex[r.i]; if (k !== last) { out.push([]); last = k; } out[out.length - 1].push(r); } return out; };
  const A = resList(mob), B = resList(tar);
  const seqA = A.map(r => r[0].obj.mol.resn[r[0].i]), seqB = B.map(r => r[0].obj.mol.resn[r[0].i]);
  // best offset by identity
  let best = 0, bestScore = -1;
  for (let off = -B.length + 1; off < A.length; off++) {
    let sc = 0; for (let k = 0; k < B.length; k++) { const j = k + off; if (j >= 0 && j < A.length && seqA[j] === seqB[k]) sc++; }
    if (sc > bestScore) { bestScore = sc; best = off; }
  }
  const pairs = [];
  for (let k = 0; k < B.length; k++) {
    const j = k + best;
    if (j < 0 || j >= A.length || seqA[j] !== seqB[k]) continue;
    const byName = new Map(B[k].map(r => [r.obj.mol.name[r.i], r.i]));
    for (const r of A[j]) { const t = byName.get(r.obj.mol.name[r.i]); if (t !== undefined) pairs.push([r.i, t]); }
  }
  return { pairs };
}

// ------------------------------------------------------------------ labels, iterate, scripts
const PROPS = ['name', 'resn', 'resi', 'resv', 'chain', 'segi', 'elem', 'b', 'q', 'ss', 'ID', 'index', 'model', 'alt', 'oneletter', 'x', 'y', 'z'];
function prop(p, o, i) {
  const m = o.mol;
  switch (p) {
    case 'name': return m.name[i]; case 'resn': return m.resn[i]; case 'resi': return m.resi[i]; case 'resv': return m.resv[i];
    case 'chain': return m.chain[i]; case 'segi': return m.segi[i]; case 'elem': return m.elem[i]; case 'alt': return m.alt[i];
    case 'b': return m.b[i]; case 'q': return m.q[i]; case 'ss': return m.ss[i]; case 'ID': return m.id[i]; case 'index': return i + 1;
    case 'model': return o.name; case 'oneletter': return AA1[m.resn[i]] || 'X';
    case 'x': return m.coords[3 * i]; case 'y': return m.coords[3 * i + 1]; case 'z': return m.coords[3 * i + 2];
  }
  return undefined;
}
const pyStr = v => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(16)))) : String(v));
function pyProp(p, o, i) {
  const t = p.trim();
  if (/^(["']).*\1$/.test(t)) return unquote(t);
  if (PROPS.includes(t)) { const v = prop(t, o, i); return t === 'b' || t === 'q' || 'xyz'.includes(t) ? String(Number(Math.fround(v))) : pyStr(v); }
  return t;
}

// The label expressions students and the L menu use: a property, "%s%s" % (resn, resi), resn+resi, a quoted string
export function labelText(expr, o, i) {
  const e = expr.trim();
  const pct = /^(["'])(.*)\1\s*%\s*\(?([^)]*)\)?\s*$/s.exec(e);
  if (pct) {
    const vals = splitTop(pct[3], ',').map(x => x.trim()).filter(Boolean).map(x => prop(x, o, i));
    let k = 0;
    return pct[2].replace(/%(\.\d+)?([sdf])/g, (_, prec, t) => {
      const v = vals[k++];
      if (t === 'd') return String(Math.trunc(Number(v)));
      if (t === 'f') return Number(v).toFixed(prec ? Number(prec.slice(1)) : 6);
      return v === undefined ? '' : String(v);
    });
  }
  if (/^(["']).*\1$/.test(e)) return unquote(e);
  if (e.includes('+')) return splitTop(e, '+').map(x => x.trim()).map(x => (/^(["']).*\1$/.test(x) ? unquote(x) : String(prop(x, o, i) ?? x))).join('');
  const m = /^str\((\w+)\)$/.exec(e);
  if (m) return String(prop(m[1], o, i));
  const v = prop(e, o, i);
  if (v !== undefined) return typeof v === 'number' && !Number.isInteger(v) ? String(Number(v.toFixed(2))) : String(v);
  return e;
}

async function runScript(file, ctx) {
  const f = unquote(file ?? '');
  const text = await this.readText(f);
  if (text === null) throw new PyErr(`FileNotFoundError: [Errno 2] No such file or directory: '${f}'`);
  this.event('runScript', { file: this.resolveFile(f).base, via: ctx.via });
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    this.print(`PyMOL>${line}`, 'cmd');
    for (const st of parseLine(line)) {
      try { await this.exec(st, 'script'); } catch (e) { if (e instanceof PyErr) this.error(e.message); else this.error(` Error: ${e.message}`); }
    }
  }
}

async function presetSimple(sel, ctx) {
  const r = this.select(sel);
  for (const ref of this.refs(r.world, r.mask)) ref.obj.reps[ref.i] = ref.obj.mol.polymer[ref.i] ? BIT.ribbon : BIT.sticks;
  this.touch(); this.emit('look');
  this.event('preset', { name: 'simple', via: ctx.via });
}

function snapshot(s) {
  return {
    view: s.view ? s.view.slice() : null,
    objs: s.molecules().map(o => ({ name: o.name, enabled: o.enabled, reps: o.reps.slice(), color: o.color.slice() })),
    bg: s.settings.bg_rgb
  };
}
function restore(s, sc) {
  for (const x of sc.objs) { const o = s.objects.get(x.name); if (o && o.mol.n === x.reps.length) { o.enabled = x.enabled; o.reps.set(x.reps); o.color.set(x.color); } }
  if (sc.view) s.requestView('set', { view: sc.view });
  s.touch(); s.emit('objects'); s.emit('look');
}

function writePDB(refs) {
  const lines = [];
  refs.forEach((r, k) => {
    const m = r.obj.mol, i = r.i;
    const c = m.coords;
    const nm = m.name[i].length < 4 && m.elem[i].length === 1 ? ' ' + m.name[i] : m.name[i];
    lines.push(`${m.hetatm[i] ? 'HETATM' : 'ATOM  '}${String(k + 1).padStart(5)} ${nm.padEnd(4)}${(m.alt[i] || ' ')}${m.resn[i].padStart(3)} ${(m.chain[i] || ' ')}${String(m.resi[i]).padStart(4)}    ${c[3 * i].toFixed(3).padStart(8)}${c[3 * i + 1].toFixed(3).padStart(8)}${c[3 * i + 2].toFixed(3).padStart(8)}${m.q[i].toFixed(2).padStart(6)}${m.b[i].toFixed(2).padStart(6)}      ${(m.segi[i] || '').padEnd(4)}${m.elem[i].toUpperCase().padStart(2)}`);
  });
  lines.push('END');
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------------ checks
// Each check in data/lessons.json is { "type": ..., "say": "what the student sees" }.
const sameMask = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
function maskOf(s, text) { try { return s.select(text).mask; } catch { return null; } }
const asColor = c => (typeof c === 'number' ? c : resolveColor(c)?.rgb);
const viaOk = (e, c) => !c.via || (c.via === 'menu' ? ['menu', 'wizard', 'mouse', 'seq'].includes(e.via) : e.via === c.via);

export const CHECKS = {
  // an object exists (by name or by the file it came from), optionally enabled or disabled
  object(s, c) {
    if (c.absent) return ![...s.objects.values()].some(o => (!c.name || o.name === c.name) && (!c.file || o.file === c.file));
    return [...s.objects.values()].some(o => (!c.name || o.name === c.name) && (!c.file || o.file === c.file) && (!c.kind || o.type === c.kind) && (c.enabled === undefined || o.enabled === c.enabled));
  },
  objectCount(s, c) { const n = s.molecules().length; return n >= (c.min ?? 0) && n <= (c.max ?? Infinity); },
  // every atom of the selection shows (or does not show) this rep. only: no other rep on them.
  rep(s, c) {
    const r = s.select(c.selection || 'all');
    if (!r.count) return false;
    const b = repBit(c.rep);
    const refs = s.refs(r.world, r.mask).filter(x => !c.enabledOnly || x.obj.enabled);
    const has = refs.map(x => (x.obj.reps[x.i] & b) !== 0);
    if (c.shown === false) return has.every(h => !h);
    if (c.any) return has.some(Boolean);
    if (!has.every(Boolean)) return false;
    if (c.only) return refs.every(x => (x.obj.reps[x.i] & ~b & ~BIT.labels) === 0);
    return true;
  },
  // no atom outside the selection shows this rep
  repOnly(s, c) {
    const inside = maskOf(s, c.selection || 'none');
    const w = s.world(); const b = repBit(c.rep);
    for (let g = 0; g < w.n; g++) if (!inside[g]) { const x = w.ref(g); if (x.obj.reps[x.i] & b) return false; }
    return true;
  },
  // every atom of the selection has this color
  color(s, c) {
    const r = s.select(c.selection || 'all');
    const want = asColor(c.color);
    if (!r.count || want === undefined) return false;
    return s.refs(r.world, r.mask).every(x => x.obj.color[x.i] === want);
  },
  // every chain in the selection is one color and each chain differs from the others
  chainColors(s, c) {
    const r = s.select(c.selection || 'all');
    const by = new Map();
    for (const x of s.refs(r.world, r.mask)) { const k = x.obj.mol.chain[x.i]; if (!by.has(k)) by.set(k, new Set()); by.get(k).add(x.obj.color[x.i]); }
    if (by.size < (c.minChains ?? 2)) return false;
    const colors = [...by.values()];
    if (!colors.every(set => set.size === 1)) return false;
    return new Set(colors.map(set => [...set][0])).size === by.size;
  },
  // helix CAs, sheet CAs and loop CAs colored as asked
  ssColors(s, c) {
    const r = s.select(`(${c.selection || 'all'}) and name CA`);
    const want = { H: asColor(c.helix ?? 'red'), S: asColor(c.sheet ?? 'yellow'), L: asColor(c.loop ?? 'green') };
    const refs = s.refs(r.world, r.mask);
    return refs.length > 0 && refs.every(x => { const ss = x.obj.mol.ss[x.i]; return x.obj.color[x.i] === want[ss === 'H' ? 'H' : ss === 'S' ? 'S' : 'L']; });
  },
  // colors follow b-factors (or residue order): same value same color, and the two ends differ
  spectrum(s, c) {
    const r = s.select(c.selection || 'all');
    const refs = s.refs(r.world, r.mask);
    if (refs.length < 2) return false;
    const by = c.by || 'b';
    const val = x => (by === 'b' ? x.obj.mol.b[x.i] : x.obj.mol.resIndex[x.i] + 1000 * s.order.indexOf(x.obj.name));
    const sorted = refs.slice().sort((a, b) => val(a) - val(b));
    const lo = sorted[0], hi = sorted[sorted.length - 1];
    if (lo.obj.color[lo.i] === hi.obj.color[hi.i]) return false;
    if (c.palette) {
      const p0 = paletteColor(c.palette, 0), p1 = paletteColor(c.palette, 1);
      if (lo.obj.color[lo.i] !== p0 || hi.obj.color[hi.i] !== p1) return false;
    }
    return new Set(refs.map(x => x.obj.color[x.i])).size >= Math.min(5, refs.length);
  },
  // a named selection exists and holds exactly these atoms (or at least minAtoms)
  selection(s, c) {
    const names = c.name ? [c.name] : [...s.selections.keys()];
    return names.some(n => {
      if (!s.selections.has(n)) return false;
      const w = s.world(); const have = s.selMask(s.selections.get(n), w);
      let count = 0; for (const v of have) count += v;
      if (c.minAtoms !== undefined && count < c.minAtoms) return false;
      if (c.maxAtoms !== undefined && count > c.maxAtoms) return false;
      if (!c.selection) return count > 0;
      const want = maskOf(s, c.selection);
      return want && sameMask(have, want);
    });
  },
  setting(s, c) {
    const v = s.setting(c.name, c.object || null);
    if (c.value === undefined) return v !== s.defaults[c.name];
    if (typeof c.value === 'number') return Math.abs(Number(v) - c.value) < 1e-4;
    return String(v).toLowerCase() === String(c.value).toLowerCase() || (resolveColor(v)?.rgb !== undefined && resolveColor(v)?.rgb === resolveColor(c.value)?.rgb);
  },
  background(s, c) { return s.bgRGB === asColor(c.color); },
  // a measurement object of this kind measures these atoms (each check atom is a one-atom selection)
  measure(s, c) {
    const kind = c.kind || 'distance';
    const want = (c.atoms || []).map(t => { try { const r = s.select(t); return r.count === 1 ? s.refs(r.world, r.mask)[0] : null; } catch { return null; } });
    if (want.some(x => !x)) return false;
    const key = a => `${a.obj.name}:${a.i}`;
    const wk = want.map(key).join('|'), wr = want.map(key).reverse().join('|');
    const inSel = (a, t) => { const m = maskOf(s, t); const w = s.world(); return m && m[w.offset.get(a.obj.name) + a.i] === 1; };
    const betweenOk = it => !c.between || (inSel(it.atoms[0], c.between[0]) && inSel(it.atoms.at(-1), c.between[1])) || (inSel(it.atoms[0], c.between[1]) && inSel(it.atoms.at(-1), c.between[0]));
    return [...s.objects.values()].some(o => o.type === kind && o.enabled && (!c.name || o.name === c.name) && (c.mode === undefined || (o.mode ?? 0) === c.mode) && o.items.some(it => { const k = it.atoms.map(key).join('|'); return (!want.length || k === wk || k === wr) && betweenOk(it); }));
  },
  // a distance object of polar contacts (mode 2) between these selections, with at least min dashes
  polar(s, c) {
    return [...s.objects.values()].some(o => o.type === 'distance' && o.mode === 2 && o.enabled && o.items.length >= (c.min ?? 1) &&
      (!c.between || o.items.every(it => { const m1 = maskOf(s, c.between[0]), m2 = maskOf(s, c.between[1]); const w = s.world(); const g = a => w.offset.get(a.obj.name) + a.i; const [p, q] = it.atoms.map(g); return (m1[p] && m2[q]) || (m1[q] && m2[p]); })));
  },
  // an align or super ran with these objects (by file), optionally recorded from real PyMOL
  aligned(s, c) {
    return s.events.some(e => (e.name === 'align' || e.name === 'super') && (!c.kind || e.name === c.kind) && (!c.mobileFile || e.mobileFile === c.mobileFile) && (!c.targetFile || e.targetFile === c.targetFile) && (c.maxRmsd === undefined || e.rmsd <= c.maxRmsd) && (c.minRmsd === undefined || e.rmsd >= c.minRmsd) && viaOk(e, c));
  },
  // something the student did. name is a command (show, color, load...) or another event (rotate, click...)
  did(s, c) {
    const evs = s.events.filter(e => (e.name === c.name || (e.name === 'command' && e.command === c.name)) && viaOk(e, c) && Object.entries(c.with || {}).every(([k, v]) => String(e[k]).toLowerCase() === String(v).toLowerCase()));
    return evs.length >= (c.times ?? 1);
  },
  label(s, c) {
    const r = s.select(c.selection || 'all');
    const refs = s.refs(r.world, r.mask).filter(x => x.obj.labels[x.i] && (x.obj.reps[x.i] & BIT.labels));
    return refs.length >= (c.min ?? 1) && (!c.text || refs.some(x => x.obj.labels[x.i].toLowerCase().includes(String(c.text).toLowerCase())));
  },
  file(s, c) { return s.made.some(m => (!c.name || m.name === c.name) && (!c.ext || m.name.toLowerCase().endsWith(c.ext)) && (!c.minLines || String(m.data || '').split('\n').filter(l => l.trim()).length >= c.minLines)); },
  image(s, c) {
    return s.events.some(e => e.name === 'png' && (c.minWidth === undefined || e.width >= c.minWidth) && (c.dpi === undefined || e.dpi >= c.dpi) && (c.ray === undefined || e.ray === c.ray) && (c.transparent === undefined || e.opaque === !c.transparent) && (c.bg === undefined || e.bg === asColor(c.bg)) && viaOk(e, c));
  },
  seqView(s, c) { return s.seqView === (c.on ?? true); },
  // active:false means the student opened the wizard during the exercise and has closed it again
  wizard(s, c) { return c.active === false ? !s.wizard && s.events.some(e => e.name === 'wizard' && e.target === 'measurement') : !!s.wizard && (!c.mode || s.wizard.mode === c.mode); },
  cartoon(s, c) { const r = s.select(c.selection || 'all'); return r.count > 0 && s.refs(r.world, r.mask).every(x => x.obj.cartoon[x.i] === c.cartoonType); },
  cwd(s, c) { return s.cwd === c.dir; }
};
export const CHECK_TYPES = Object.keys(CHECKS);

Session.prototype.opaque = function () { return String(this.settings.ray_opaque_background) !== '0' && String(this.settings.ray_opaque_background) !== 'off'; };

export function checkState(s, checks = []) {
  return checks.map(c => ({ ok: s.check(c), say: c.say || c.type }));
}
export { PyErr };
