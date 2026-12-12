// PyMOL's atom selection language, for the practice PyMOL. Precedence follows PyMOL's own table
// (layer3/Selector.cpp): not 0x70, and 0x60, bound_to 0x50, or / in / like 0x40,
// around / expand / within / beyond / near_to / first / last 0x30, byres / bychain / byobject /
// neighbor 0x20. Higher binds tighter. The tests compare atom counts with real PyMOL.
//
// A "world" is every atom of every molecule object, flattened (see World in session.js):
//   n, obj[] (object name), objIndex[], name[], resn[], resi[], resv[], chain[], segi[], alt[], elem[],
//   b[], q[], id[], index[] (1-based within its object), ss[], hetatm[], polymer[], bb[], donor[], acceptor[],
//   adj[] (bonded neighbours, global indices), coords (Float32Array, 3n), enabled[], visible(i), hasRep(i, rep),
//   residueKey[], chainKey[], molKey[], named (Map name -> Uint8Array mask), objectNames[]

export class SelectionError extends Error {}
const VDW = { H: 1.2, C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, SE: 1.9 };

const K = (prec, kind, op) => ({ prec, kind, op });
// kind: un (prefix operator), bin (binary), post (postfix with a number), of (postfix "X of sele"),
//       zero (no argument), val (takes a value), cmp (takes comparison and number)
const KEYWORDS = new Map();
const def = (names, k) => names.split(' ').forEach(n => KEYWORDS.set(n, k));
def('not !', K(0x70, 'un', 'not'));
def('neighbor nbr.', K(0x20, 'un', 'neighbor'));
def('byfragment byfrag bf.', K(0x20, 'un', 'bymol'));
def('byresidue byresi byres br.', K(0x20, 'un', 'byres'));
def('bychain bc.', K(0x20, 'un', 'bychain'));
def('byobject byobj bo.', K(0x20, 'un', 'byobj'));
def('bound_to bto.', K(0x50, 'un', 'bound_to'));
def('bymolecule bymol bm.', K(0x20, 'un', 'bymol'));
def('bysegment byseg bysegi bs.', K(0x20, 'un', 'byseg'));
def('bycalpha bca. byca', K(0x30, 'un', 'bycalpha'));
def('first', K(0x30, 'un', 'first'));
def('last', K(0x30, 'un', 'last'));
def('and &', K(0x60, 'bin', 'and'));
def('or + |', K(0x40, 'bin', 'or'));
def('-', K(0x60, 'bin', 'andnot'));
def('in', K(0x40, 'bin', 'in'));
def('like l.', K(0x40, 'bin', 'like'));
def('all *', K(0x90, 'zero', 'all'));
def('none', K(0x90, 'zero', 'none'));
def('hetatm het', K(0x80, 'zero', 'hetatm'));
def('hydrogens hydro h.', K(0x90, 'zero', 'hydro'));
def('hba. hba acceptors acc.', K(0x90, 'zero', 'acceptors'));
def('hbd. hbd donors don.', K(0x90, 'zero', 'donors'));
def('visible vis v.', K(0x90, 'zero', 'visible'));
def('enabled', K(0x90, 'zero', 'enabled'));
def('around a.', K(0x30, 'post', 'around'));
def('expand x.', K(0x30, 'post', 'expand'));
def('extend xt.', K(0x30, 'post', 'extend'));
def('gap', K(0x80, 'post', 'gap'));
def('name n.', K(0x80, 'val', 'name'));
def('symbol element elem e.', K(0x80, 'val', 'elem'));
def('residue resi resident resid i.', K(0x80, 'val', 'resi'));
def('rep', K(0x80, 'val', 'rep'));
def('altloc alt', K(0x80, 'val', 'alt'));
def('chain c.', K(0x80, 'val', 'chain'));
def('segment segid segi s.', K(0x80, 'val', 'segi'));
def('ss', K(0x80, 'val', 'ss'));
def('object o. model m.', K(0x80, 'val', 'model'));
def('index idx.', K(0x80, 'val', 'index'));
def('id ID', K(0x80, 'val', 'id'));
def('rank', K(0x80, 'val', 'rank'));
def('resn r.', K(0x80, 'val', 'resn'));
def('pepseq ps.', K(0x80, 'val', 'pepseq'));
def('state', K(0x80, 'val', 'state'));
def('b', K(0x80, 'cmp', 'b'));
def('q', K(0x80, 'cmp', 'q'));
def('x', K(0x80, 'cmp', 'x'));
def('y', K(0x80, 'cmp', 'y'));
def('z', K(0x80, 'cmp', 'z'));
def('within w.', K(0x30, 'of', 'within'));
def('near_to nto.', K(0x30, 'of', 'near_to'));
def('beyond be.', K(0x30, 'of', 'beyond'));
def('polymer pol.', K(0x90, 'zero', 'polymer'));
def('polymer.protein', K(0x90, 'zero', 'protein'));
def('polymer.nucleic', K(0x90, 'zero', 'nucleic'));
def('solvent sol.', K(0x90, 'zero', 'solvent'));
def('organic org.', K(0x90, 'zero', 'organic'));
def('inorganic ino.', K(0x90, 'zero', 'inorganic'));
def('metals', K(0x90, 'zero', 'metals'));
def('backbone bb.', K(0x90, 'zero', 'bb'));
def('sidechain sc.', K(0x90, 'zero', 'sc'));
def('bonded', K(0x80, 'zero', 'bonded'));
def('present pr.', K(0x80, 'zero', 'all'));

export const RESERVED = new Set([...KEYWORDS.keys()].filter(k => /^[a-z_.]+$/i.test(k)));

const AA3 = new Set('ALA ARG ASN ASP CYS GLN GLU GLY HIS ILE LEU LYS MET PHE PRO SER THR TRP TYR VAL MSE SEC PYL HID HIE HIP HSD HSE HSP CYX ASH GLH LYN'.split(' '));
export const AA1 = { ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C', GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H', ILE: 'I', LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F', PRO: 'P', SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V' };
export const isAminoAcid = resn => AA3.has(String(resn).toUpperCase());
const SOLVENT = new Set(['HOH', 'WAT', 'H2O', 'SOL', 'TIP', 'TIP3', 'DOD', 'SPC']);
export const isSolvent = resn => SOLVENT.has(String(resn).toUpperCase());
const METALS = new Set(['LI', 'NA', 'K', 'RB', 'CS', 'BE', 'MG', 'CA', 'SR', 'BA', 'AL', 'ZN', 'FE', 'CU', 'MN', 'CO', 'NI', 'CD', 'HG', 'PT', 'AU', 'AG', 'PB', 'SN', 'CR', 'V', 'TI', 'MO', 'W']);

// ------------------------------------------------------------------ tokens
function tokenize(text) {
  const out = [];
  const s = String(text);
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')' || c === '!' || c === '&' || c === '|') { out.push(c); i++; continue; }
    if (c === '"' || c === "'") {
      const j = s.indexOf(c, i + 1);
      if (j < 0) throw new SelectionError('Malformed selection.');
      out.push({ quoted: s.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (c === '<' || c === '>' || c === '=') {
      let j = i + 1;
      if (s[j] === '=') j++;
      out.push(s.slice(i, j));
      i = j;
      continue;
    }
    let j = i;
    while (j < s.length && !/[\s()!&|<>=]/.test(s[j])) {
      if ((s[j] === '"' || s[j] === "'") && j > i) { const k = s.indexOf(s[j], j + 1); j = k < 0 || /[\s()]/.test(s.slice(j + 1, k)) ? j + 1 : k + 1; continue; }
      j++;
    }
    out.push(s.slice(i, j));
    i = j;
  }
  return out;
}

const word = t => (typeof t === 'string' ? t : t.quoted);
const lower = t => (typeof t === 'string' ? t.toLowerCase() : null);

// ------------------------------------------------------------------ parser
export function parseSelection(text) {
  const toks = tokenize(text);
  if (!toks.length) throw new SelectionError('Malformed selection.');
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const kw = t => (typeof t === 'string' ? KEYWORDS.get(t) || KEYWORDS.get(t.toLowerCase()) : undefined);
  const fail = () => { throw new SelectionError('Malformed selection.'); };

  function number() {
    const t = next();
    const v = Number(word(t ?? ''));
    if (t === undefined || !Number.isFinite(v)) fail();
    return v;
  }

  function primary() {
    const t = next();
    if (t === undefined) fail();
    if (t === '(') {
      const e = expr(0);
      if (next() !== ')') fail();
      return e;
    }
    if (t === ')') fail();
    const k = kw(t);
    if (k) {
      if (k.kind === 'un') return { op: k.op, a: expr(k.prec) };
      if (k.kind === 'zero') return { op: k.op };
      if (k.kind === 'val') {
        const v = next();
        if (v === undefined || v === ')' || v === '(') fail();
        return { op: k.op, value: word(v), quoted: typeof v !== 'string' };
      }
      if (k.kind === 'cmp') {
        let c = next();
        if (!['<', '>', '=', '<=', '>=', '=='].includes(c)) fail();
        const v = number();
        return { op: 'cmp', field: k.op, cmp: c, value: v };
      }
      fail(); // a binary or postfix operator where a selection should start
    }
    const w = word(t);
    if (typeof t === 'string' && t.includes('/')) return { op: 'macro', value: t };
    if (typeof t === 'string' && t.includes('`')) return { op: 'macro', value: t };
    return { op: 'named', value: w };
  }

  function expr(minPrec) {
    let left = primary();
    for (;;) {
      const t = peek();
      if (t === undefined || t === ')') break;
      const k = kw(t);
      if (!k) fail(); // two selections in a row with nothing between them
      if (k.prec <= minPrec) break;
      if (k.kind === 'bin') { next(); left = { op: k.op, a: left, b: expr(k.prec) }; continue; }
      if (k.kind === 'post') { next(); left = { op: k.op, a: left, cutoff: number() }; continue; }
      if (k.kind === 'of') {
        next();
        const cutoff = number();
        const of = next();
        if (lower(of) !== 'of') fail();
        left = { op: k.op, a: left, cutoff, b: expr(k.prec) };
        continue;
      }
      fail();
    }
    return left;
  }

  const ast = expr(0);
  if (p !== toks.length) fail();
  return ast;
}

// ------------------------------------------------------------------ value matching
function globRe(pat, ci) {
  const esc = String(pat).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + esc + '$', ci ? 'i' : '');
}
// "CA+CB" "C*" ; an empty entry matches blank
function listMatcher(value, ci) {
  const parts = String(value).split('+');
  const res = parts.map(p => (p.includes('*') || p.includes('?') ? globRe(p, ci) : null));
  const plain = new Set(parts.filter((_, k) => !res[k]).map(p => (ci ? p.toUpperCase() : p)));
  return v => {
    const x = ci ? String(v).toUpperCase() : String(v);
    if (plain.has(x)) return true;
    return res.some(r => r && r.test(v));
  };
}
// "8-20+30" "50:55" "1*" ; numbers compare by residue number
function resiMatcher(value) {
  const parts = String(value).split('+');
  const tests = parts.map(p => {
    const m = /^(\\?-?\d+)[A-Za-z]?[-:](\\?-?\d+)[A-Za-z]?$/.exec(p);
    if (m) { const lo = Number(m[1].replace('\\', '')), hi = Number(m[2].replace('\\', '')); return (resi, resv) => resv >= lo && resv <= hi; }
    if (p.includes('*')) { const r = globRe(p, true); return resi => r.test(resi); }
    const v = p.replace('\\', '');
    return resi => String(resi).toUpperCase() === v.toUpperCase();
  });
  return (resi, resv) => tests.some(t => t(resi, resv));
}

// ------------------------------------------------------------------ evaluation
export function evaluate(world, ast) {
  const n = world.n;
  const mask = () => new Uint8Array(n);
  const fill = f => { const m = mask(); for (let i = 0; i < n; i++) if (f(i)) m[i] = 1; return m; };
  const by = (m, key) => {
    const keep = new Set();
    for (let i = 0; i < n; i++) if (m[i]) keep.add(key[i]);
    return fill(i => keep.has(key[i]));
  };
  const near = (a, b, cutoff, test) => {
    // atoms i where test(i, closest distance to any b atom) holds, using a grid on the b atoms
    const c = world.coords, cell = Math.max(cutoff, 1);
    const grid = new Map();
    const keyOf = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (let j = 0; j < n; j++) if (b[j]) {
      const k = keyOf(c[3 * j], c[3 * j + 1], c[3 * j + 2]);
      let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(j);
    }
    const out = mask(), c2 = cutoff * cutoff;
    for (let i = 0; i < n; i++) {
      if (!a[i]) continue;
      const x = c[3 * i], y = c[3 * i + 1], z = c[3 * i + 2];
      const gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) for (let dz = -1; dz <= 1 && !hit; dz++) {
        const l = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
        if (!l) continue;
        for (const j of l) {
          const ex = c[3 * j] - x, ey = c[3 * j + 1] - y, ez = c[3 * j + 2] - z;
          if (ex * ex + ey * ey + ez * ez <= c2) { hit = true; break; }
        }
      }
      if (test(hit)) out[i] = 1;
    }
    return out;
  };
  const allOf = () => fill(() => true);

  function ev(node) {
    switch (node.op) {
      case 'all': return allOf();
      case 'none': return mask();
      case 'not': { const a = ev(node.a); return fill(i => !a[i]); }
      case 'and': { const a = ev(node.a), b = ev(node.b); return fill(i => a[i] && b[i]); }
      case 'andnot': { const a = ev(node.a), b = ev(node.b); return fill(i => a[i] && !b[i]); }
      case 'or': { const a = ev(node.a), b = ev(node.b); return fill(i => a[i] || b[i]); }
      case 'in': case 'like': {
        const a = ev(node.a), b = ev(node.b);
        const sig = i => node.op === 'in' ? `${world.segi[i]}/${world.chain[i]}/${world.resn[i]}/${world.resi[i]}/${world.name[i]}` : `${world.resi[i]}/${world.name[i]}`;
        const keys = new Set(); for (let i = 0; i < n; i++) if (b[i]) keys.add(sig(i));
        return fill(i => a[i] && keys.has(sig(i)));
      }
      case 'byres': return by(ev(node.a), world.residueKey);
      case 'bychain': return by(ev(node.a), world.chainKey);
      case 'byobj': return by(ev(node.a), world.obj);
      case 'byseg': return by(ev(node.a), world.segKey);
      case 'bymol': return by(ev(node.a), world.molKey);
      case 'bycalpha': {
        const r = by(ev(node.a), world.residueKey);
        return fill(i => r[i] && world.name[i] === 'CA' && world.polymer[i]);
      }
      case 'first': case 'last': {
        const a = ev(node.a), m = mask();
        if (node.op === 'first') { for (let i = 0; i < n; i++) if (a[i]) { m[i] = 1; break; } }
        else for (let i = n - 1; i >= 0; i--) if (a[i]) { m[i] = 1; break; }
        return m;
      }
      case 'bound_to': {
        const a = ev(node.a), m = mask();
        for (let i = 0; i < n; i++) if (a[i]) for (const j of world.adj[i]) m[j] = 1;
        return m;
      }
      case 'neighbor': {
        const a = ev(node.a), m = mask();
        for (let i = 0; i < n; i++) if (a[i]) for (const j of world.adj[i]) if (!a[j]) m[j] = 1;
        return m;
      }
      case 'around': { const a = ev(node.a); const r = near(allOf(), a, node.cutoff, h => h); return fill(i => r[i] && !a[i]); }
      case 'expand': { const a = ev(node.a); const r = near(allOf(), a, node.cutoff, h => h); return fill(i => r[i] || a[i]); }
      case 'extend': {
        let a = ev(node.a);
        for (let k = 0; k < node.cutoff; k++) { const m = a.slice(); for (let i = 0; i < n; i++) if (a[i]) for (const j of world.adj[i]) m[j] = 1; a = m; }
        return a;
      }
      case 'gap': {
        // PyMOL: atoms whose van der Waals surface is more than cutoff from every atom of the selection
        const a = ev(node.a), c = world.coords, vdw = i => VDW[String(world.elem[i]).toUpperCase()] ?? 1.8;
        const ids = []; for (let j = 0; j < n; j++) if (a[j]) ids.push(j);
        return fill(i => ids.every(j => Math.hypot(c[3 * i] - c[3 * j], c[3 * i + 1] - c[3 * j + 1], c[3 * i + 2] - c[3 * j + 2]) - vdw(i) - vdw(j) > node.cutoff));
      }
      case 'within': { const a = ev(node.a), b = ev(node.b); return near(a, b, node.cutoff, h => h); }
      case 'near_to': { const a = ev(node.a), b = ev(node.b); const r = near(a, b, node.cutoff, h => h); return fill(i => r[i] && !b[i]); }
      case 'beyond': { const a = ev(node.a), b = ev(node.b); return near(a, b, node.cutoff, h => !h); }
      case 'hydro': return fill(i => world.elem[i] === 'H' || world.elem[i] === 'D');
      case 'hetatm': return fill(i => world.hetatm[i]);
      case 'donors': return fill(i => world.donor[i]);
      case 'acceptors': return fill(i => world.acceptor[i]);
      case 'visible': return fill(i => world.visible(i));
      case 'enabled': return fill(i => world.enabled[i]);
      case 'polymer': case 'protein': return fill(i => world.polymer[i]);
      case 'nucleic': return mask();
      case 'solvent': return fill(i => isSolvent(world.resn[i]));
      case 'organic': return fill(i => !world.polymer[i] && !isSolvent(world.resn[i]) && world.hasCarbon(i));
      case 'inorganic': return fill(i => !world.polymer[i] && !isSolvent(world.resn[i]) && !world.hasCarbon(i));
      case 'metals': return fill(i => METALS.has(String(world.elem[i]).toUpperCase()));
      case 'bb': return fill(i => world.bb[i]);
      case 'sc': return fill(i => world.polymer[i] && !world.bb[i]);
      case 'bonded': return fill(i => world.adj[i].length > 0);
      case 'name': { const f = listMatcher(node.value, true); return fill(i => f(world.name[i])); }
      case 'resn': { const f = listMatcher(node.value, true); return fill(i => f(world.resn[i])); }
      case 'elem': { const f = listMatcher(node.value, true); return fill(i => f(world.elem[i])); }
      case 'chain': { const f = listMatcher(node.value, false); return fill(i => f(world.chain[i])); }
      case 'segi': { const f = listMatcher(node.value, false); return fill(i => f(world.segi[i])); }
      case 'alt': { const f = listMatcher(node.value, false); return fill(i => f(world.alt[i])); }
      case 'ss': { const f = listMatcher(node.value, true); return fill(i => f(world.ss[i])); }
      case 'model': { const f = listMatcher(node.value, false); return fill(i => f(world.obj[i])); }
      case 'resi': { const f = resiMatcher(node.value); return fill(i => f(world.resi[i], world.resv[i])); }
      case 'index': case 'id': case 'rank': {
        const f = resiMatcher(node.value);
        const arr = node.op === 'index' ? world.index : node.op === 'id' ? world.id : world.rank;
        return fill(i => f(String(arr[i]), arr[i]));
      }
      case 'rep': {
        const reps = String(node.value).split('+').map(r => r.toLowerCase());
        return fill(i => reps.some(r => world.hasRep(i, r)));
      }
      case 'pepseq': {
        const seq = String(node.value).toUpperCase();
        const m = mask();
        for (const run of world.residueRuns()) {
          const letters = run.map(r => AA1[world.resn[r[0]]] || 'X').join('');
          let k = letters.indexOf(seq);
          while (k >= 0) { for (let r = k; r < k + seq.length; r++) for (const i of run[r]) m[i] = 1; k = letters.indexOf(seq, k + 1); }
        }
        return m;
      }
      case 'state': return allOf();
      case 'cmp': {
        const get = node.field === 'b' ? (i => world.b[i]) : node.field === 'q' ? (i => world.q[i]) : (i => world.coords[3 * i + 'xyz'.indexOf(node.field)]);
        const v = node.value;
        const t = { '<': (a) => a < v, '>': (a) => a > v, '=': (a) => Math.abs(a - v) < 1e-4, '==': (a) => Math.abs(a - v) < 1e-4, '<=': (a) => a <= v, '>=': (a) => a >= v }[node.cmp];
        return fill(i => t(get(i)));
      }
      case 'macro': return macro(node.value);
      case 'named': return named(node.value);
    }
    throw new SelectionError('Malformed selection.');
  }

  function named(w) {
    let name = w, quiet = false;
    if (name.startsWith('?')) { quiet = true; name = name.slice(1); }
    if (name.startsWith('%')) name = name.slice(1);
    const hit = world.named.get(name);
    if (hit) return hit.length === n ? hit : mask();
    if (world.objectNames.includes(name)) return fill(i => world.obj[i] === name);
    if (name.includes('*')) {
      const r = globRe(name, false);
      const objs = new Set(world.objectNames.filter(o => r.test(o)));
      const sels = [...world.named.keys()].filter(s => r.test(s));
      if (objs.size || sels.length) {
        const m = fill(i => objs.has(world.obj[i]));
        for (const s of sels) { const x = world.named.get(s); for (let i = 0; i < n; i++) if (x[i]) m[i] = 1; }
        return m;
      }
    }
    if (quiet) return mask();
    throw new SelectionError(`Invalid selection name "${name}".`);
  }

  // /object/segi/chain/resn`resi/name, or from the right without the leading slash
  function macro(text) {
    const fieldsAll = ['object', 'segi', 'chain', 'resi', 'name'];
    let parts = text.split('/');
    let fields;
    if (text.startsWith('/')) { parts = parts.slice(1); fields = fieldsAll.slice(0, parts.length); }
    else fields = fieldsAll.slice(fieldsAll.length - parts.length);
    let m = allOf();
    fields.forEach((f, k) => {
      const v = parts[k];
      if (v === '' || v === undefined) return;
      let sub;
      if (f === 'object') sub = named(v);
      else if (f === 'resi' && v.includes('`')) {
        const [rn, ri] = v.split('`');
        const a = rn ? ev({ op: 'resn', value: rn }) : allOf(), b = ri ? ev({ op: 'resi', value: ri }) : allOf();
        sub = fill(i => a[i] && b[i]);
      } else sub = ev({ op: f, value: v });
      m = fill(i => m[i] && sub[i]);
    });
    return m;
  }

  return ev(ast);
}

// Convenience: evaluate text, give the mask. Throws SelectionError with PyMOL's wording.
export function selectMask(world, text) {
  return evaluate(world, parseSelection(text));
}
