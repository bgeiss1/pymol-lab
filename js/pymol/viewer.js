// Draws a practice PyMOL session with 3Dmol.js. One 3Dmol model per molecule object holds every
// atom; each PyMOL representation is a style added to the atoms that show it, so (as in PyMOL)
// sticks and cartoon can sit on the same atoms and every atom keeps its own color.
import { hex, resolveColor } from './colors.js';
import { repBit } from './session.js';

const $3D = () => globalThis.$3Dmol;
const B = r => repBit(r);
const fnum = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : d; };

export class Viewer {
  constructor(el, session) {
    this.el = el;
    this.s = session;
    this.v = $3D().createViewer(el, { backgroundColor: '#000000', antialias: true, preserveDrawingBuffer: true });
    this.models = new Map();   // object name -> { model, mol, coordStamp }
    this.surfKeys = new Map(); // object name -> { key, ids }
    this.pending = false;
    this.first = true;
    this.unsub = session.on((what) => {
      if (['objects', 'look', 'coords', 'settings', 'wizard'].includes(what)) this.schedule();
      if (what === 'view') this.takeViewRequests();
      if (what === 'image') this.makeImage();
      if (what === 'ray') this.flashRay();
    });
    this.ro = new ResizeObserver(() => { this.v.resize(); this.v.render(); });
    this.ro.observe(el);
    this.v.setViewChangeCallback?.(() => this.saveView());
    this.rockT = 0;
    this.loop = () => {
      if (this.dead) return;
      if (this.s.rocking) { const a = Math.sin(this.rockT += 0.03) * 0.6; this.v.rotate(a, 'y'); this.v.render(); }
      requestAnimationFrame(this.loop);
    };
    requestAnimationFrame(this.loop);
    this.watchBackgroundClicks();
    this.schedule();
  }

  // 3Dmol reports a click only when it lands on an atom, so a left click with no atom pick
  // alongside it is a click on empty space. The check is deferred by a turn because the pick
  // arrives on mouseup, which the browser fires after pointerup. A drag rotates the view and
  // must not deselect, so anything that moved more than a few pixels is ignored.
  watchBackgroundClicks() {
    this.lastPick = 0;
    let down = null;
    this.onDown = ev => { down = ev.button === 0 ? { x: ev.clientX, y: ev.clientY } : null; };
    this.onUp = ev => {
      const d = down; down = null;
      if (ev.button !== 0 || !d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) return;
      setTimeout(() => { if (!this.dead && performance.now() - this.lastPick > 150) this.s.backgroundClick(); }, 0);
    };
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointerup', this.onUp);
  }

  destroy() {
    this.dead = true;
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointerup', this.onUp);
    this.unsub?.(); this.ro.disconnect(); try { this.v.clear(); } catch { /* gone */ } this.el.innerHTML = ''; }

  schedule() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); this.takeViewRequests(); });
  }

  bg() { return hex(this.s.bgRGB); }
  // labels follow label_color "front": white on a dark background, black on a light one
  front() { const c = this.s.bgRGB; const l = 0.3 * ((c >> 16) & 255) + 0.59 * ((c >> 8) & 255) + 0.11 * (c & 255); return l > 128 ? '#000000' : '#ffffff'; }

  buildModel(o) {
    const m = o.mol, ssOf = new Array(m.n);
    // PyMOL keeps secondary structure on the C-alpha. 3Dmol wants it on every atom of the residue.
    const resSS = new Map();
    for (let i = 0; i < m.n; i++) if (m.name[i] === 'CA') resSS.set(m.resIndex[i], m.ss[i]);
    for (let i = 0; i < m.n; i++) { const ss = resSS.get(m.resIndex[i]); ssOf[i] = ss === 'H' ? 'h' : ss === 'S' ? 's' : 'c'; }
    const atoms = [];
    for (let i = 0; i < m.n; i++) {
      atoms.push({
        elem: m.elem[i], x: m.coords[3 * i], y: m.coords[3 * i + 1], z: m.coords[3 * i + 2], serial: i, index: i,
        resn: m.resn[i], resi: m.resv[i], atom: m.name[i], chain: m.chain[i], hetflag: !m.polymer[i],
        bonds: m.adj[i].slice(), bondOrder: m.adj[i].map(() => 1), ss: ssOf[i], b: m.b[i], pmobj: o.name
      });
    }
    const model = this.v.addModel();
    model.addAtoms(atoms);
    model.setClickable({}, true, atom => { this.lastPick = performance.now(); this.s.clickAtom(atom.pmobj, atom.serial); });
    return model;
  }

  syncCoords(rec, o) {
    const c = o.mol.coords;
    const atoms = rec.model.selectedAtoms({});
    for (let k = 0; k < atoms.length; k++) { const i = atoms[k].serial; atoms[k].x = c[3 * i]; atoms[k].y = c[3 * i + 1]; atoms[k].z = c[3 * i + 2]; }
  }

  draw() {
    const s = this.s, v = this.v;
    v.setBackgroundColor(this.bg(), 1);
    v.setProjection?.(String(s.settings.orthoscopic) === 'on' || s.settings.orthoscopic === '1' ? 'orthographic' : 'perspective');
    v.enableFog?.(!['off', '0'].includes(String(s.settings.depth_cue)));
    v.removeAllShapes();
    v.removeAllLabels();
    const live = new Set();
    for (const o of s.molecules()) {
      if (!o.enabled) continue;
      live.add(o.name);
      let rec = this.models.get(o.name);
      if (!rec || rec.mol !== o.mol) { if (rec) v.removeModel(rec.model); rec = { model: this.buildModel(o), mol: o.mol, id: (this.nModels = (this.nModels || 0) + 1) }; this.models.set(o.name, rec); }
      else this.syncCoords(rec, o);
      this.styleObject(o, rec.model);
    }
    for (const [name, rec] of this.models) if (!live.has(name)) { v.removeModel(rec.model); this.models.delete(name); }
    this.drawSurfaces(live);
    this.drawLabels();
    this.drawMeasurements();
    this.drawIndicators();
    if (this.first && s.molecules().length) { v.zoomTo(); this.first = false; this.saveView(); }
    if (!s.molecules().length) this.first = true;
    v.render();
  }

  styleObject(o, model) {
    const s = this.s, m = o.mol;
    const set = (name) => fnum(s.setting(name, o.name), fnum(s.settings[name], 0));
    const colorfunc = a => hex(o.color[a.serial]);
    const has = (i, r) => (o.reps[i] & B(r)) !== 0;
    model.setStyle({}, {});
    const add = (rep, style) => model.setStyle({ predicate: a => has(a.serial, rep) }, style, true);
    const any = rep => { for (let i = 0; i < m.n; i++) if (has(i, rep)) return true; return false; };
    if (any('lines')) add('lines', { line: { colorfunc, linewidth: set('line_width') || 1.5 } });
    if (any('sticks')) add('sticks', { stick: { colorfunc, radius: set('stick_radius') || 0.25, opacity: 1 - set('stick_transparency') } });
    if (any('spheres')) add('spheres', { sphere: { colorfunc, scale: set('sphere_scale') || 1, opacity: 1 - set('sphere_transparency') } });
    if (any('nb_spheres')) add('nb_spheres', { sphere: { colorfunc, scale: (set('nb_spheres_size') || 0.25) / 1.5 } });
    if (any('nonbonded')) model.setStyle({ predicate: a => has(a.serial, 'nonbonded') && !m.adj[a.serial].length }, { sphere: { colorfunc, scale: 0.12 } }, true);
    if (any('dots')) add('dots', { sphere: { colorfunc, scale: 0.25, opacity: 0.5 } });
    if (any('cartoon')) {
      // the C-alpha decides how its residue's cartoon is drawn, as in PyMOL
      const ca = new Map();
      for (let i = 0; i < m.n; i++) if (m.name[i] === 'CA') ca.set(m.resIndex[i], i);
      const typeOf = i => o.cartoon[ca.get(m.resIndex[i]) ?? i] || 'automatic';
      const cc = s.setting('cartoon_color', o.name);
      const fixed = cc && cc !== 'default' ? resolveColor(cc)?.rgb : null;
      const cartoonColor = a => hex(fixed ?? o.color[ca.get(m.resIndex[a.serial]) ?? a.serial]);
      const opacity = 1 - set('cartoon_transparency');
      const shown = i => has(ca.get(m.resIndex[i]) ?? i, 'cartoon') && m.polymer[i];
      const groups = { plain: [], tube: [], putty: [], skip: [] };
      for (let i = 0; i < m.n; i++) if (shown(i)) {
        const t = typeOf(i);
        (t === 'skip' ? groups.skip : t === 'putty' ? groups.putty : ['tube', 'loop'].includes(t) ? groups.tube : groups.plain).push(i);
      }
      const inG = g => { const st = new Set(g); return a => st.has(a.serial); };
      if (groups.plain.length) model.setStyle({ predicate: inG(groups.plain) }, { cartoon: { colorfunc: cartoonColor, opacity, arrows: true } }, true);
      if (groups.tube.length) model.setStyle({ predicate: inG(groups.tube) }, { cartoon: { colorfunc: cartoonColor, opacity, style: 'trace', thickness: 0.5 } }, true);
      if (groups.putty.length) model.setStyle({ predicate: inG(groups.putty) }, { cartoon: { colorfunc: cartoonColor, opacity, style: 'trace', thickness: 0.7 } }, true);
    }
    if (any('ribbon')) add('ribbon', { cartoon: { colorfunc, style: 'trace', thickness: 0.15 } });
  }

  drawSurfaces(live) {
    const s = this.s, v = this.v;
    for (const o of s.molecules()) {
      const rec = this.models.get(o.name);
      const old = this.surfKeys.get(o.name);
      if (!rec || !o.enabled) { if (old) { old.ids.forEach(id => Promise.resolve(id).then(x => v.removeSurface(x))); this.surfKeys.delete(o.name); } continue; }
      const m = o.mol;
      const surf = [], mesh = [];
      for (let i = 0; i < m.n; i++) { if (o.reps[i] & B('surface')) surf.push(i); if (o.reps[i] & B('mesh')) mesh.push(i); }
      const t = fnum(s.setting('transparency', o.name), 0);
      const sc = s.setting('surface_color', o.name);
      const fixed = sc && sc !== 'default' ? resolveColor(sc)?.rgb : null;
      let h = 0; for (let i = 0; i < m.n; i++) h = (h * 31 + o.color[i] + (o.reps[i] & (B('surface') | B('mesh')))) | 0;
      const c = o.mol.coords;
      const key = [rec.id, surf.length, mesh.length, t, fixed, h, c[0], c[1], c[c.length - 1]].join(':');
      if (old && old.key === key) continue;
      if (old) old.ids.forEach(id => Promise.resolve(id).then(x => v.removeSurface(x)));
      const ids = [];
      const colorfunc = a => hex(fixed ?? o.color[a.serial]);
      const all = { model: rec.model };
      if (surf.length) { const st = new Set(surf); ids.push(v.addSurface($3D().SurfaceType.MS, { opacity: 1 - t, colorfunc }, { model: rec.model, predicate: a => st.has(a.serial) }, all)); }
      if (mesh.length) { const st = new Set(mesh); ids.push(v.addSurface($3D().SurfaceType.MS, { wireframe: true, opacity: 0.9, colorfunc }, { model: rec.model, predicate: a => st.has(a.serial) }, all)); }
      this.surfKeys.set(o.name, { key, ids });
    }
    for (const [name, old] of this.surfKeys) if (!live.has(name)) { old.ids.forEach(id => Promise.resolve(id).then(x => v.removeSurface(x))); this.surfKeys.delete(name); }
  }

  drawLabels() {
    const s = this.s;
    const size = fnum(s.settings.label_size, 14);
    const lc = s.settings.label_color;
    const color = lc && lc !== 'front' && lc !== 'default' ? hex(resolveColor(lc)?.rgb ?? 0xffffff) : this.front();
    for (const o of s.molecules()) {
      if (!o.enabled) continue;
      const c = o.mol.coords;
      for (let i = 0; i < o.mol.n; i++) {
        if (!o.labels[i] || !(o.reps[i] & B('labels'))) continue;
        this.v.addLabel(String(o.labels[i]), { position: { x: c[3 * i], y: c[3 * i + 1], z: c[3 * i + 2] + 0.5 }, fontColor: color, fontSize: size, showBackground: false, inFront: true, alignment: 'center' });
      }
    }
  }

  drawMeasurements() {
    const s = this.s, v = this.v;
    for (const o of s.objects.values()) {
      if (!o.enabled || o.type === 'molecule' || !o.items) continue;
      const col = hex(o.color ?? 0xffff00);
      for (const it of o.items) {
        if (!it.atoms.every(a => a.obj.enabled !== false && s.objects.get(a.obj.name) === a.obj)) continue;
        const P = it.atoms.map(a => { const c = a.obj.mol.coords; return { x: c[3 * a.i], y: c[3 * a.i + 1], z: c[3 * a.i + 2] }; });
        if (o.type === 'alignment') { v.addLine({ start: P[0], end: P[1], color: col, dashed: false }); continue; }
        if (o.showDashes !== false) {
          const segs = o.type === 'distance' ? [[0, 1]] : o.type === 'angle' ? [[0, 1], [1, 2]] : [[0, 1], [1, 2], [2, 3]];
          for (const [a, b] of segs) v.addCylinder({ start: P[a], end: P[b], radius: 0.06, color: col, dashed: true, dashLength: 0.25, gapLength: 0.22, fromCap: 0, toCap: 0 });
        }
        if (o.showLabels !== false && it.value !== undefined) {
          const mid = o.type === 'distance' ? avg(P[0], P[1]) : o.type === 'angle' ? P[1] : avg(P[1], P[2]);
          v.addLabel(it.value.toFixed(1), { position: mid, fontColor: col, fontSize: 13, showBackground: false, inFront: true, alignment: 'center' });
        }
      }
    }
  }

  // pink squares on the atoms of enabled selections, and the atoms picked so far in the wizard
  drawIndicators() {
    const s = this.s, v = this.v;
    const shown = new Map();
    for (const [name, sel] of s.selections) {
      if (!s.selEnabled.get(name)) continue;
      for (const [objName, set] of sel) { const o = s.objects.get(objName); if (!o || !o.enabled) continue; if (!shown.has(o)) shown.set(o, new Set()); for (const i of set) shown.get(o).add(i); }
    }
    for (const [o, set] of shown) {
      const c = o.mol.coords;
      let k = 0;
      for (const i of set) {
        if (k++ > 4000) break;
        v.addSphere({ center: { x: c[3 * i], y: c[3 * i + 1], z: c[3 * i + 2] }, radius: 0.22, color: '#ff4dff' });
      }
    }
    for (const p of s.wizard?.picks || []) {
      const c = p.obj.mol.coords, i = p.i;
      v.addSphere({ center: { x: c[3 * i], y: c[3 * i + 1], z: c[3 * i + 2] }, radius: 0.5, color: '#ffffff', opacity: 0.6 });
    }
  }

  // ------------------------------------------------------------------ the camera
  selPredicate(sel) {
    const r = this.s.select(sel);
    const w = r.world;
    return a => { const off = w.offset.get(a.pmobj); return off !== undefined && r.mask[off + a.serial] === 1; };
  }

  takeViewRequests() {
    const s = this.s, v = this.v;
    if (!s.viewRequests.length) return;
    const reqs = s.viewRequests.splice(0);
    this.draw();
    for (const q of reqs) {
      try {
        if (q.kind === 'zoom') { if (q.first) { this.first = false; } v.zoomTo(q.selection ? { predicate: this.selPredicate(q.selection) } : {}); }
        else if (q.kind === 'center') v.center({ predicate: this.selPredicate(q.selection) });
        else if (q.kind === 'reset') { v.setView([0, 0, 0, 0, 0, 0, 0, 1]); v.zoomTo(); }
        else if (q.kind === 'orient') this.orient(q.selection);
        else if (q.kind === 'turn') v.rotate(q.angle, q.axis);
        else if (q.kind === 'move') { if (q.axis === 'z') v.zoom(Math.pow(1.02, q.distance)); else v.translate(q.axis === 'x' ? q.distance * 5 : 0, q.axis === 'y' ? -q.distance * 5 : 0); }
        else if (q.kind === 'set') this.setPyMOLView(q.view);
      } catch { /* an empty selection leaves the view alone */ }
    }
    v.render();
    this.saveView();
  }

  // orient: largest spread of the atoms along x, next along y, as PyMOL does
  orient(sel) {
    const pred = this.selPredicate(sel);
    const pts = [];
    for (const rec of this.models.values()) for (const a of rec.model.selectedAtoms({})) if (pred(a)) pts.push([a.x, a.y, a.z]);
    if (pts.length < 3) { this.v.zoomTo({ predicate: pred }); return; }
    const c = [0, 1, 2].map(k => pts.reduce((s, p) => s + p[k], 0) / pts.length);
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const p of pts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (p[i] - c[i]) * (p[j] - c[j]);
    const { vecs } = jacobi(C);
    let [e1, e2] = vecs;
    const e3 = cross(e1, e2);
    const R = [e1, e2, e3]; // rows: world -> view
    const q = matToQuat(R);
    this.v.zoomTo({ predicate: pred });
    const view = this.v.getView();
    view[4] = q[0]; view[5] = q[1]; view[6] = q[2]; view[7] = q[3];
    this.v.setView(view);
    this.v.zoomTo({ predicate: pred });
  }

  // 3Dmol's view as PyMOL's 18 numbers (rotation matrix, camera position, origin, clipping, orthoscopic)
  saveView() {
    try {
      const g = this.v.getView();
      const R = quatToMat([g[4], g[5], g[6], g[7]]);
      const ortho = String(this.s.settings.orthoscopic) === 'on' ? 1 : 0;
      const dist = -Math.abs(g[3] || 100);
      this.s.view = [R[0][0], R[1][0], R[2][0], R[0][1], R[1][1], R[2][1], R[0][2], R[1][2], R[2][2], 0, 0, dist, -g[0], -g[1], -g[2], Math.abs(dist) - 30, Math.abs(dist) + 30, ortho ? 1 : 0];
    } catch { /* no view yet */ }
  }

  setPyMOLView(V) {
    const R = [[V[0], V[3], V[6]], [V[1], V[4], V[7]], [V[2], V[5], V[8]]];
    const q = matToQuat(R);
    this.v.setView([-V[12], -V[13], -V[14], Math.abs(V[11]), q[0], q[1], q[2], q[3]]);
  }

  // ------------------------------------------------------------------ images
  flashRay() {
    this.el.classList.add('raying');
    setTimeout(() => this.el.classList.remove('raying'), 350);
  }

  makeImage() {
    const s = this.s, p = s.pendingImage;
    if (!p) return;
    s.pendingImage = null;
    this.draw();
    if (!p.opaque) { this.v.setBackgroundColor(this.bg(), 0); this.v.render(); }
    const src = this.v.getCanvas();
    const out = document.createElement('canvas');
    out.width = p.width; out.height = p.height;
    const g = out.getContext('2d');
    if (p.opaque) { g.fillStyle = this.bg(); g.fillRect(0, 0, out.width, out.height); }
    // keep the shape of the view, centred, filling the image
    const sw = src.width, sh = src.height, scale = Math.max(out.width / sw, out.height / sh);
    g.drawImage(src, (out.width - sw * scale) / 2, (out.height - sh * scale) / 2, sw * scale, sh * scale);
    const url = out.toDataURL('image/png');
    if (!p.opaque) { this.v.setBackgroundColor(this.bg(), 1); this.v.render(); }
    const f = s.made.find(m => m.name === p.name);
    if (f) { f.data = url; f.width = p.width; f.height = p.height; f.opaque = p.opaque; }
    s.emit('files');
  }

  png() { return this.v.pngURI(); }
}

const avg = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// eigenvectors of a symmetric 3x3 matrix, largest eigenvalue first
function jacobi(A) {
  const a = A.map(r => r.slice());
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p][q] ** 2;
    if (off < 1e-12) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return { vals: order.map(i => a[i][i]), vecs: order.map(i => [V[0][i], V[1][i], V[2][i]]) };
}

function matToQuat(R) {
  const tr = R[0][0] + R[1][1] + R[2][2];
  let x, y, z, w;
  if (tr > 0) { const S = Math.sqrt(tr + 1) * 2; w = 0.25 * S; x = (R[2][1] - R[1][2]) / S; y = (R[0][2] - R[2][0]) / S; z = (R[1][0] - R[0][1]) / S; }
  else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) { const S = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2; w = (R[2][1] - R[1][2]) / S; x = 0.25 * S; y = (R[0][1] + R[1][0]) / S; z = (R[0][2] + R[2][0]) / S; }
  else if (R[1][1] > R[2][2]) { const S = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2; w = (R[0][2] - R[2][0]) / S; x = (R[0][1] + R[1][0]) / S; y = 0.25 * S; z = (R[1][2] + R[2][1]) / S; }
  else { const S = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2; w = (R[1][0] - R[0][1]) / S; x = (R[0][2] + R[2][0]) / S; y = (R[1][2] + R[2][1]) / S; z = 0.25 * S; }
  return [x, y, z, w];
}

function quatToMat([x, y, z, w]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]
  ];
}
