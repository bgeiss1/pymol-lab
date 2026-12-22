// The practice PyMOL window: menu bar, output and PyMOL> command line, the button bar, the 3D
// viewer with the object panel (A S H L C menus), the sequence viewer, the Measurement wizard
// and the mouse matrix. Every menu item runs a PyMOL command string through the same engine the
// command line uses, so the two routes always agree.
import { pymolData } from './colors.js';
import { Viewer } from './viewer.js';
import { HOME } from './session.js';
import { AA1 } from './select.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };

// PyMOL writes colored menu text with codes like \933 (one digit each for red, green, blue)
function menuLabel(text) {
  const parts = String(text ?? '').split(/(\\\d{3})/);
  let out = '', open = false;
  for (const p of parts) {
    const m = /^\\(\d)(\d)(\d)$/.exec(p);
    if (m) {
      if (open) out += '</span>';
      const [r, g, b] = [m[1], m[2], m[3]].map(d => Math.round(Number(d) * 255 / 9));
      const plain = m[1] === m[2] && m[2] === m[3] && ['9', '0'].includes(m[1]);
      out += plain ? '<span>' : `<span class="mc" style="color:rgb(${r},${g},${b})">`;
      open = true;
    } else out += esc(p);
  }
  if (open) out += '</span>';
  return out;
}

const SEL_MODES = ['Atoms', 'Residues', 'Chains', 'Segments', 'Objects', 'Molecules', 'C-alphas'];
const WIZ_MODES = { pairs: 'Distances', angle: 'Angles', dihed: 'Dihedrals', hbond: 'Polar Contacts' };
const WIZ_OBJ = { merge: 'Merge With Previous', overwr: 'Replace Previous', append: 'Create New Object' };

export class PyMOLWindow {
  constructor(root, session, { onFile } = {}) {
    this.root = root;
    this.s = session;
    this.onFile = onFile;
    this.histPos = -1;
    root.innerHTML = '';
    root.classList.add('pm-root');
    const w = this.win = el('div', 'pm-window');
    w.innerHTML = `
      <div class="pm-title"><span class="pm-dots"><i></i><i></i><i></i></span><span>PyMOL</span></div>
      <nav class="pm-menubar" role="menubar"></nav>
      <div class="pm-top">
        <div class="pm-console">
          <div class="pm-output" role="log" aria-live="polite" tabindex="0"></div>
          <label class="pm-cmd"><span>PyMOL&gt;</span><input type="text" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="PyMOL command line"></label>
        </div>
        <div class="pm-buttons"></div>
      </div>
      <div class="pm-main">
        <div class="pm-viewport">
          <div class="pm-seq" hidden></div>
          <div class="pm-3d"></div>
          <div class="pm-prompt" hidden></div>
        </div>
        <aside class="pm-panel">
          <div class="pm-objects" role="list"></div>
          <div class="pm-wizard" hidden></div>
          <div class="pm-mouse"></div>
        </aside>
      </div>
      <div class="pm-files"></div>`;
    root.appendChild(w);
    this.$ = sel => w.querySelector(sel);
    this.output = this.$('.pm-output');
    this.input = this.$('.pm-cmd input');
    this.viewer = new Viewer(this.$('.pm-3d'), session);
    this.buildMenubar();
    this.buildButtons();
    this.bindInput();
    this.bindSeqDrag();
    this.shown = 0;
    this.unsub = session.on((what, extra) => {
      if (what === 'output') this.drawOutput();
      if (['objects', 'look', 'settings', 'wizard'].includes(what)) this.schedulePanel();
      if (what === 'files') this.drawFiles();
      if (what === 'rename') this.renamePrompt(extra?.name);
    });
    this.drawOutput(); this.drawPanel(); this.drawFiles();
    document.addEventListener('pointerdown', this.closer = ev => { if (!ev.target.closest('.pm-menu, .pm-menubar > button, .pm-objects button')) this.closeMenus(); });
  }

  destroy() {
    this.unsub?.();
    this.viewer.destroy();
    document.removeEventListener('pointerdown', this.closer);
    this.closeMenus();
    this.root.innerHTML = '';
  }

  async run(cmd, via = 'menu') { await this.s.run(cmd, via); }

  // ------------------------------------------------------------------ output and command line
  drawOutput() {
    const out = this.s.out;
    if (this.shown > out.length) { this.output.innerHTML = ''; this.shown = 0; }
    const frag = document.createDocumentFragment();
    for (; this.shown < out.length; this.shown++) frag.appendChild(el('div', `pm-line ${out[this.shown].kind}`, esc(out[this.shown].text) || '&nbsp;'));
    this.output.appendChild(frag);
    while (this.output.childNodes.length > 1500) this.output.firstChild.remove();
    this.output.scrollTop = this.output.scrollHeight;
  }

  bindInput() {
    const inp = this.input;
    inp.addEventListener('keydown', async ev => {
      const h = this.s.history;
      if (ev.key === 'Enter') {
        const t = inp.value;
        inp.value = '';
        this.histPos = -1;
        await this.run(t, 'cmd');
      } else if (ev.key === 'ArrowUp') {
        if (!h.length) return;
        this.histPos = this.histPos < 0 ? h.length - 1 : Math.max(0, this.histPos - 1);
        inp.value = h[this.histPos]; ev.preventDefault();
      } else if (ev.key === 'ArrowDown') {
        if (this.histPos < 0) return;
        this.histPos++;
        if (this.histPos >= h.length) { this.histPos = -1; inp.value = ''; } else inp.value = h[this.histPos];
        ev.preventDefault();
      } else if (ev.key === 'Tab') {
        // complete a command name, as PyMOL's Tab key does
        ev.preventDefault();
        const t = inp.value;
        if (/[\s,]/.test(t)) return;
        const names = (pymolData().commands || []).filter(c => c.startsWith(t));
        if (names.length === 1) inp.value = names[0] + ' ';
        else if (names.length > 1) {
          let p = names[0]; for (const n of names) while (!n.startsWith(p)) p = p.slice(0, -1);
          inp.value = p;
          this.s.print(names.join('  '));
        }
      }
    });
  }

  // ------------------------------------------------------------------ menu bar
  buildMenubar() {
    const bar = this.$('.pm-menubar');
    for (const top of pymolData().mainMenu) {
      if (top[0] !== 'menu') continue;
      const b = el('button', '', esc(top[1]));
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.onclick = ev => {
        const open = this.menus?.[0]?.owner === b;
        this.closeMenus();
        if (open) return;
        const r = b.getBoundingClientRect();
        this.openMenu(this.mainItems(top[2], [top[1]]), r.left, r.bottom, 0, b);
      };
      b.onmouseenter = () => { if (this.menus?.length && this.menus[0].owner?.parentElement === bar && this.menus[0].owner !== b) b.click(); };
      bar.appendChild(b);
    }
  }

  // main menu entries -> our menu items
  mainItems(list, path) {
    const out = [];
    const s = this.s;
    for (const it of list) {
      const kind = it[0];
      if (kind === 'separator') { out.push({ sep: true }); continue; }
      if (kind === 'open_recent_menu') continue;
      if (kind === 'menu') {
        let sub = it[2];
        if (it[1] === 'Plugin' || !sub.length) sub = [['command', '(no plugins in the practice copy)', '<python>']];
        out.push({ label: esc(it[1]), sub: () => this.mainItems(sub, [...path, it[1]]) });
        continue;
      }
      const label = it[1], p = [...path, label];
      if (kind === 'command') out.push({ label: esc(label), run: () => (it[2] === '<python>' ? this.pythonItem(p) : this.run(it[2])) });
      else if (kind === 'check') {
        const setting = it[2], on = it[3] ?? 1;
        const cur = String(s.settings[setting] ?? '');
        const checked = ['on', '1', String(on), Number(on).toFixed(5)].includes(cur) && !['off', '0', '0.00000'].includes(cur);
        out.push({ label: esc(label), check: checked, run: () => this.run(`set ${setting}, ${checked ? (on === 1 ? 'off' : 0) : on}`) });
      } else if (kind === 'radio') {
        const setting = it[2], val = it[3];
        const cur = String(s.settings[setting] ?? '');
        const checked = cur === String(val) || (Number(cur) === Number(val) && cur !== '') || (setting === 'bg_rgb' && this.bgMatches(val));
        out.push({ label: esc(label), radio: checked, run: () => this.run(`set ${setting}, ${val}`) });
      }
    }
    return out;
  }

  bgMatches(val) {
    const named = { 0: 0xffffff, 1: 0x000000, 104: 0x7f7f7f, 134: 0xcccccc };
    return named[val] !== undefined && Math.abs((this.s.bgRGB & 255) - (named[val] & 255)) < 3;
  }

  // the main menu items PyMOL runs as Python (dialogs, mostly)
  pythonItem(path) {
    const p = path.join(' > ');
    const s = this.s;
    const routes = {
      'File > Open...': () => this.openDialog(),
      'File > Get PDB...': () => this.askDialog('Get PDB', 'PDB code', '', v => v && this.run(`fetch ${v}`)),
      'File > Save Session': () => this.saveDialog('Save Session', 'session.pse', v => this.run(`save ${v}`)),
      'File > Save Session As...': () => this.saveDialog('Save Session As', 'session.pse', v => this.run(`save ${v}`)),
      'File > Export Molecule...': () => this.exportMolecule(),
      'File > Export Image As > PNG...': () => this.pngDialog(),
      'File > Log File > Open...': () => this.saveDialog('Open Log File', 'log.pml', v => this.run(`log_open ${v}`)),
      'File > Log File > Append...': () => this.saveDialog('Append to Log File', 'log.pml', v => this.run(`log_open ${v}, a`)),
      'File > Log File > Resume...': () => this.saveDialog('Resume Log File', 'log.pml', v => this.run(`log_open ${v}, a`)),
      'File > Log File > Close': () => this.run('log_close'),
      'File > Run Script...': () => this.openDialog({ title: 'Run Script', filter: /\.(pml|py)$/i, action: f => this.run(`run ${f}`), label: 'Run' }),
      'File > Working Directory > Change...': () => this.askDialog('Change Working Directory', 'Folder', s.cwd, v => v && this.run(`cd ${v}`)),
      'File > Working Directory > File Browser': () => this.openDialog({ title: 'File Browser', action: null }),
      'File > Reinitialize > Everything': () => this.run('reinitialize'),
      'File > Quit': () => s.note(' The practice PyMOL stays open. In real PyMOL, File > Quit closes the program (and asks before it throws away unsaved work).'),
      'Help > About PyMOL': () => s.print(' PyMOL(TM) Molecular Graphics System, open-source version 3.x.\n This practice copy runs in your browser and copies the PyMOL window. It is not PyMOL itself.'),
      'Help > How to Cite PyMOL': () => s.print(' The PyMOL Molecular Graphics System, Version 3.x, Schrodinger, LLC.'),
      'Edit > Undo [Ctrl-Z]': () => s.note(' The practice PyMOL has no undo. Click Start over, or run the commands again.'),
      'Edit > Redo [Ctrl-Y]': () => s.note(' The practice PyMOL has no redo.'),
      'Display > Sequence Mode > Residue Codes': () => this.run('set seq_view_format, 0'),
      'Scene > Scenes...': () => this.run('scene'),
      'Scene > Next [PgDn]': () => this.nextScene(1),
      'Scene > Previous [PgUp]': () => this.nextScene(-1)
    };
    if (/^Scene > Store > F(\d+)$/.test(p)) return this.run(`scene ${path.at(-1)}, store`);
    if (/^Scene > Recall > F(\d+)$/.test(p)) return this.run(`scene ${path.at(-1)}, recall`);
    if (/^Scene > Clear > F(\d+)$/.test(p)) return this.run(`scene ${path.at(-1)}, clear`);
    if (/^Help > /.test(p) && !routes[p]) return s.note(` In real PyMOL, Help > ${path.at(-1)} opens a web page. The command line has help too: type help, or help show.`);
    if (/^Mouse > /.test(p)) return s.note(' The practice PyMOL keeps 3-Button Viewing: left drag rotates, middle drag (or Ctrl and drag) moves, right drag (or the wheel) zooms.');
    if (routes[p]) return routes[p]();
    s.note(` The practice PyMOL does not have ${path.join(' > ')}. Real PyMOL does.`);
  }

  nextScene(d) {
    const keys = [...this.s.scenes.keys()];
    if (!keys.length) return this.s.note(' No scenes stored yet. Store one with scene F1, store (or Scene > Store > F1).');
    this.sceneAt = ((this.sceneAt ?? -1) + d + keys.length) % keys.length;
    this.run(`scene ${keys[this.sceneAt]}, recall`);
  }

  // ------------------------------------------------------------------ popup menus
  openMenu(items, x, y, depth = 0, owner = null) {
    this.menus = (this.menus || []).filter(m => { if (m.depth >= depth) { m.node.remove(); return false; } return true; });
    if (depth === 0) this.menuDark = !!owner?.closest('.pm-panel');
    const node = el('div', 'pm-menu' + (this.menuDark ? ' dark' : ''));
    node.setAttribute('role', 'menu');
    for (const it of items) {
      if (it.sep) { node.appendChild(el('div', 'pm-sep')); continue; }
      if (it.title) { node.appendChild(el('div', 'pm-mtitle', it.label)); continue; }
      const b = el('button', 'pm-mi' + (it.sub ? ' has-sub' : ''), `<span class="pm-tick">${it.check ? '✓' : it.radio ? '●' : ''}</span><span class="pm-ml">${it.label}</span>${it.sub ? '<span class="pm-arrow">▸</span>' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      if (it.sub) {
        const open = () => { const r = b.getBoundingClientRect(); this.openMenu(it.sub(), r.right - 2, r.top - 4, depth + 1, b); };
        b.onmouseenter = open; b.onclick = open;
      } else {
        b.onmouseenter = () => { this.menus = this.menus.filter(m => { if (m.depth > depth) { m.node.remove(); return false; } return true; }); };
        b.onclick = async () => { this.closeMenus(); await it.run?.(); };
      }
      node.appendChild(b);
    }
    document.body.appendChild(node);
    // keep the menu on screen
    const r = node.getBoundingClientRect();
    const vw = innerWidth, vh = innerHeight;
    let left = x, top = y;
    if (left + r.width > vw - 4) left = depth && owner ? Math.max(4, owner.getBoundingClientRect().left - r.width + 2) : vw - r.width - 4;
    // a menu never covers the button that opened it: a long top menu scrolls instead of moving up
    if (top + r.height > vh - 4) {
      if (depth === 0 && vh - top > 220) node.style.maxHeight = `${vh - top - 8}px`;
      else top = Math.max(4, vh - r.height - 4);
    }
    // never cover the button that opened the menu: slide it to the button's left instead
    if (depth === 0 && owner) {
      const o = owner.getBoundingClientRect();
      const h = Math.min(r.height, parseFloat(node.style.maxHeight) || r.height);
      const covers = left < o.right && left + r.width > o.left && top < o.bottom && top + h > o.top;
      if (covers) left = Math.max(4, o.left - r.width - 2);
    }
    node.style.left = `${left + scrollX}px`; node.style.top = `${top + scrollY}px`;
    this.menus.push({ node, depth, owner });
  }

  closeMenus() { for (const m of this.menus || []) m.node.remove(); this.menus = []; }

  // ------------------------------------------------------------------ the object panel and its menus
  schedulePanel() {
    if (this.panelPending) return;
    this.panelPending = true;
    requestAnimationFrame(() => { this.panelPending = false; this.drawPanel(); });
  }

  drawPanel() {
    const s = this.s;
    const box = this.$('.pm-objects');
    const rows = [{ name: 'all', kind: 'all', enabled: true }];
    for (const n of s.order) {
      if (s.objects.has(n)) { const o = s.objects.get(n); rows.push({ name: n, kind: o.type === 'molecule' ? 'obj' : 'dist', enabled: o.enabled }); }
      else if (s.selections.has(n)) rows.push({ name: n, kind: 'sele', enabled: !!s.selEnabled.get(n) });
    }
    box.innerHTML = '';
    for (const r of rows) {
      const row = el('div', `pm-row ${r.kind}${r.enabled ? '' : ' off'}`);
      row.setAttribute('role', 'listitem');
      const nm = el('button', 'pm-name', esc(r.kind === 'sele' ? `(${r.name})` : r.name));
      nm.type = 'button';
      nm.title = r.kind === 'all' ? 'all objects' : `click to ${r.enabled ? 'hide' : 'show'} ${r.name}`;
      nm.onclick = () => { if (r.kind === 'all') return; this.run(`${r.enabled ? 'disable' : 'enable'} ${r.name}`); };
      row.appendChild(nm);
      for (const [letter, what] of [['A', 'action'], ['S', 'show'], ['H', 'hide'], ['L', 'labels'], ['C', 'color']]) {
        const b = el('button', `pm-asc pm-${letter}`, letter);
        b.type = 'button';
        b.title = { A: 'Action', S: 'Show', H: 'Hide', L: 'Label', C: 'Color' }[letter];
        b.setAttribute('aria-label', `${b.title} menu for ${r.name}`);
        if (letter === 'L' && r.kind === 'dist') b.disabled = true;
        b.onclick = () => {
          const open = this.menus?.[0]?.owner === b;
          this.closeMenus();
          if (open) return;
          const items = this.panelItems(r, what);
          if (!items) return;
          const rect = b.getBoundingClientRect();
          this.openMenu(items, rect.right, rect.top, 0, b);
        };
        row.appendChild(b);
      }
      box.appendChild(row);
    }
    this.drawWizard();
    this.drawMouse();
    this.drawSeq();
  }

  panelKey(kind, what) {
    if (kind === 'dist') return { action: 'simple_action|dist', show: 'measurement_show|dist', hide: 'measurement_hide|dist', color: 'measurement_color|dist' }[what];
    if (kind === 'all') return { action: 'all_action|all', show: 'mol_show|all', hide: 'mol_hide|all', labels: 'mol_labels|all', color: 'mol_color|all' }[what];
    if (kind === 'sele') return { action: 'sele_action|sele', show: 'mol_show|sele', hide: 'mol_hide|sele', labels: 'mol_labels|sele', color: 'mol_color|sele' }[what];
    return { action: 'mol_action|obj', show: 'mol_show|obj', hide: 'mol_hide|obj', labels: 'mol_labels|obj', color: 'mol_color|obj' }[what];
  }

  panelItems(row, what) {
    const data = pymolData().panelMenus[this.panelKey(row.kind, what)];
    if (!data) return null;
    const self = { obj: 'ZZOBJ', sele: 'ZZSEL', dist: 'ZZDIST', all: 'ZZALL' }[row.kind];
    return this.convertPanel(data, row, self);
  }

  convertPanel(list, row, self) {
    const s = this.s;
    const mols = s.molecules().map(o => o.name);
    const others = [...s.objects.values()].filter(o => o.type !== 'molecule').map(o => o.name);
    const sels = [...s.selections.keys()];
    const out = [];
    const subst = (cmd, extra = {}) => {
      let c = String(cmd);
      for (const [k, v] of Object.entries(extra)) c = c.replaceAll(k, v);
      return c.replaceAll(self, row.name).replaceAll('ZZALL', 'all');
    };
    for (const it of list) {
      const [kind, label, cmd] = it;
      if (kind === 0) { out.push({ sep: true }); continue; }
      if (kind === 2) { out.push({ title: true, label: menuLabel(label) }); continue; }
      // template entries: one per object or selection
      const ph = /^(ZZOBJ|ZZOTHER|ZZSEL|ZZDIST)$/.exec(String(label))?.[1];
      if (ph && ph !== self) {
        let names = [];
        if (row.kind === 'sele') names = ph === 'ZZOBJ' ? mols : [];
        else if (ph === 'ZZOTHER') names = mols.filter(n => n !== row.name);
        else if (ph === 'ZZSEL') names = sels;
        else if (ph === 'ZZDIST') names = others.filter(n => n !== row.name);
        for (const n of names) {
          if (Array.isArray(cmd)) out.push({ label: esc(n), sub: () => this.convertPanel(JSON.parse(subst(JSON.stringify(cmd), { [ph]: n })), row, self) });
          else out.push({ label: esc(n), run: () => this.panelRun(subst(cmd, { [ph]: n })) });
        }
        continue;
      }
      if (Array.isArray(cmd)) out.push({ label: menuLabel(label), sub: () => this.convertPanel(cmd, row, self) });
      else out.push({ label: menuLabel(label), run: () => this.panelRun(subst(cmd)) });
    }
    if (!out.some(x => !x.sep && !x.title)) out.push({ label: '<i>(none)</i>', run: () => {} });
    return out;
  }

  panelRun(cmd) {
    if (cmd === '<python>') return this.s.note(' The practice PyMOL does not have this menu item. Real PyMOL does.');
    return this.run(cmd);
  }

  // ------------------------------------------------------------------ buttons
  buildButtons() {
    const rows = [
      [['Reset', 'reset'], ['Zoom', 'zoom'], ['Orient', 'orient'], ['Draw/PNG', () => this.pngDialog()], ['Ray', () => this.pngDialog({ ray: true })]],
      [['Unpick', 'unpick'], ['Deselect', 'deselect'], ['Rock', 'rock'], ['Get View', 'get_view']],
      [['|<', 'rewind'], ['<', 'backward'], ['Stop', 'mstop'], ['Play', 'mplay'], ['>', 'forward'], ['>|', 'ending'], ['MClear', 'mclear']],
      [['Builder', null], ['Properties', null], ['Rebuild', 'rebuild']]
    ];
    const box = this.$('.pm-buttons');
    for (const r of rows) {
      const line = el('div', 'pm-brow');
      for (const [label, act] of r) {
        const b = el('button', 'pm-btn', esc(label));
        b.type = 'button';
        b.onclick = () => {
          if (typeof act === 'function') return act();
          if (!act) return this.s.note(` The practice PyMOL does not have the ${label} panel. Real PyMOL does.`);
          if (['rewind', 'backward', 'forward', 'ending', 'mclear'].includes(act)) return this.s.note(' The practice PyMOL has no movie frames. Real PyMOL uses these buttons to step through a movie or a trajectory.');
          this.run(act);
        };
        line.appendChild(b);
      }
      box.appendChild(line);
    }
  }

  // ------------------------------------------------------------------ the Measurement wizard
  drawWizard() {
    const s = this.s, box = this.$('.pm-wizard'), prompt = this.$('.pm-prompt');
    const wz = s.wizard;
    box.hidden = !wz; prompt.hidden = !wz;
    if (!wz) return;
    const what = ['atom', 'residue', 'chain', 'segment', 'object', 'molecule', 'C-alpha'][Number(s.settings.mouse_selection_mode) || 0];
    const n = wz.picks.length;
    prompt.textContent = `Please click on the ${['first', 'second', 'third', 'fourth'][n] || 'next'} ${what}...`;
    box.innerHTML = '<div class="pm-wtitle">Measurement</div>';
    const mk = (label, fn, cls = '') => { const b = el('button', 'pm-wbtn ' + cls, esc(label)); b.type = 'button'; b.onclick = fn; box.appendChild(b); return b; };
    const modeBtn = mk(WIZ_MODES[wz.mode] || wz.mode, () => {
      const r = modeBtn.getBoundingClientRect();
      this.closeMenus();
      this.openMenu([{ title: true, label: 'Measurement Mode' }, ...Object.entries(WIZ_MODES).map(([k, v]) => ({ label: v, radio: wz.mode === k, run: () => this.run(`cmd.get_wizard().set_mode("${k}")`) }))], r.left, r.bottom, 0, modeBtn);
    }, 'menu');
    const objBtn = mk(WIZ_OBJ[wz.objectMode] || wz.objectMode, () => {
      const r = objBtn.getBoundingClientRect();
      this.closeMenus();
      this.openMenu([{ title: true, label: 'New Measurements?' }, ...Object.entries(WIZ_OBJ).map(([k, v]) => ({ label: v, radio: wz.objectMode === k, run: () => this.run(`cmd.get_wizard().set_object_mode("${k}")`) }))], r.left, r.bottom, 0, objBtn);
    }, 'menu');
    mk('Delete Last Object', () => this.run('cmd.get_wizard().delete_last()'));
    mk('Delete All Measurements', () => this.run('cmd.get_wizard().delete_all()'));
    mk('Done', () => this.run('cmd.set_wizard()'));
  }

  // ------------------------------------------------------------------ the mouse matrix
  drawMouse() {
    const s = this.s, k = Number(s.settings.mouse_selection_mode) || 0;
    const box = this.$('.pm-mouse');
    box.innerHTML = `<div class="pm-mm">Mouse Mode <b>3-Button Viewing</b></div>
<pre>Buttons  L    M    R  Wheel
 &amp;Keys  Rota Move MovZ Slab
 Shft   +Box -Box Clip MovS
 Ctrl   +/-  PkAt Pk1  MvSZ
 CtSh   Sele Orig Clip MovZ
SnglClk +/-  Cent Menu
DblClk  Menu  -   PkAt</pre>`;
    const b = el('button', 'pm-selmode', `Selecting <b>${SEL_MODES[k]}</b>`);
    b.type = 'button';
    b.title = 'Click to change what a click on the molecule selects';
    b.onclick = () => this.run(`set mouse_selection_mode, ${(k + 1) % 7}`);
    box.appendChild(b);
    box.appendChild(el('div', 'pm-state', 'State &nbsp;&nbsp;1/&nbsp;&nbsp;&nbsp;1'));
  }

  // Click or drag across the sequence, as in PyMOL. Bound once on the strip, which outlives
  // every redraw, because the residue spans inside it are rebuilt whenever anything changes.
  // A drag of one residue is just a click, so the existing toggle behaviour is untouched.
  bindSeqDrag() {
    const box = this.$('.pm-seq');
    let anchor = null, last = null, spans = [];
    // A drag follows the pointer's x along the line it started on, not what is under the
    // pointer, because the row is 16px tall and drifting off it should not end the range.
    // Positions are read once, when the drag starts, and are relative to that line.
    const measure = line => {
      const base = line.offsetLeft;
      spans = [...line.querySelectorAll('.pm-sres')].map(e => ({ e, a: e.offsetLeft - base, b: e.offsetLeft - base + e.offsetWidth }));
    };
    const spanAt = x => {
      if (!anchor || !spans.length) return null;
      const px = x - anchor.parentElement.getBoundingClientRect().left;
      let best = spans[0], bestD = Infinity;
      for (const s of spans) {
        const d = px < s.a ? s.a - px : px > s.b ? px - s.b : 0;
        if (d < bestD) { bestD = d; best = s; }
        if (!d) break;
      }
      return best.e;
    };
    const range = (a, b) => {
      const all = [...a.parentElement.querySelectorAll('.pm-sres')];
      const i = all.indexOf(a), j = all.indexOf(b);
      return all.slice(Math.min(i, j), Math.max(i, j) + 1);
    };
    const band = list => {
      for (const e of box.querySelectorAll('.pm-sres.band')) e.classList.remove('band');
      for (const e of list) e.classList.add('band');
    };
    box.addEventListener('pointerdown', ev => {
      const r = ev.button === 0 ? ev.target.closest?.('.pm-sres') : null;
      if (!r) return;
      ev.preventDefault(); // otherwise the browser drags a text selection across the letters
      anchor = last = r;
      measure(r.parentElement);
      band([r]);
      try { box.setPointerCapture(ev.pointerId); } catch { /* no capture, moves still arrive */ }
    });
    box.addEventListener('pointermove', ev => {
      if (!anchor) return;
      const r = spanAt(ev.clientX);
      if (!r || r === last) return;
      last = r;
      band(range(anchor, last));
    });
    const finish = ev => {
      if (!anchor) return;
      const list = range(anchor, last || anchor);
      const obj = anchor.parentElement.dataset.obj;
      anchor = last = null;
      spans = [];
      band([]);
      try { box.releasePointerCapture(ev.pointerId); } catch { /* already released */ }
      if (!obj) return;
      if (list.length === 1) this.s.clickAtom(obj, +list[0].dataset.ca, { fromSeq: true });
      else this.s.dragSelect(obj, list.map(e => +e.dataset.ca));
    };
    box.addEventListener('pointerup', finish);
    box.addEventListener('pointercancel', finish);
  }

  // ------------------------------------------------------------------ the sequence viewer
  drawSeq() {
    const s = this.s, box = this.$('.pm-seq');
    box.hidden = !s.seqView;
    if (!s.seqView) return;
    const sele = s.selections.get('sele');
    const on = !!s.selEnabled.get('sele');
    box.innerHTML = '';
    for (const o of s.molecules()) {
      if (!o.enabled) continue;
      const m = o.mol;
      const line = el('div', 'pm-sline');
      line.dataset.obj = o.name;
      line.appendChild(el('span', 'pm-sobj', esc(o.name)));
      let lastChain = null, count = 0;
      for (const [r0, r1] of m.residues) {
        const i0 = r0, ch = m.chain[i0];
        if (ch !== lastChain) { line.appendChild(el('span', 'pm-schain', `/${esc(ch)}/`)); lastChain = ch; count = 0; }
        const code = AA1[m.resn[i0]] || (/^(HOH|WAT)$/.test(m.resn[i0]) ? 'O' : m.resn[i0]);
        const ca = (() => { for (let i = r0; i < r1; i++) if (m.name[i] === 'CA') return i; return r0; })();
        const picked = on && sele?.get(o.name)?.has(ca);
        const b = el('span', 'pm-sres' + (picked ? ' on' : '') + (code.length > 1 ? ' het' : ''), esc(code));
        b.title = `${m.resn[i0]} ${m.resi[i0]} (chain ${ch})`;
        b.dataset.num = m.resi[i0];
        b.dataset.ca = ca; // bindSeqDrag reads this, so a click and a drag go the same way
        if (count++ % 10 === 0) b.classList.add('tick'); // the number printed above every tenth
        line.appendChild(b);
      }
      box.appendChild(line);
    }
  }

  // ------------------------------------------------------------------ files and dialogs
  allFiles() {
    const s = this.s;
    const here = s.cwd === HOME;
    const course = here ? [...s.files.keys()].map(n => ({ name: n, kind: 'course' })) : [];
    const made = s.made.filter(m => m.dir === s.cwd).map(m => ({ name: m.name, kind: m.kind, made: m }));
    return [...course, ...made];
  }

  dialog(title, body, buttons) {
    this.win.querySelector('.pm-dialog')?.remove();
    const d = el('div', 'pm-dialog');
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', title);
    d.innerHTML = `<div class="pm-dtitle">${esc(title)}</div><div class="pm-dbody"></div><div class="pm-dbtns"></div>`;
    d.querySelector('.pm-dbody').append(...(Array.isArray(body) ? body : [body]));
    for (const [label, fn, primary] of buttons) {
      const b = el('button', 'pm-btn' + (primary ? ' primary' : ''), esc(label));
      b.type = 'button';
      b.onclick = async () => { const keep = await fn?.(); if (keep !== true) d.remove(); };
      d.querySelector('.pm-dbtns').appendChild(b);
    }
    this.win.appendChild(d);
    d.querySelector('input')?.focus();
    d.addEventListener('keydown', ev => { if (ev.key === 'Escape') d.remove(); if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') d.querySelector('.pm-btn.primary')?.click(); });
    return d;
  }

  openDialog({ title = 'Open', filter = null, action = f => this.run(`load ${f}`), label = 'Open' } = {}) {
    const s = this.s;
    const files = this.allFiles();
    const list = el('div', 'pm-flist');
    const field = el('input', 'pm-field');
    field.type = 'text'; field.placeholder = 'File name'; field.setAttribute('aria-label', 'File name');
    const where = el('div', 'pm-where', `Look in: <code>${esc(s.cwd.replace('/Users/student', '~'))}</code>`);
    for (const f of files) {
      const b = el('button', 'pm-file' + (filter && !filter.test(f.name) ? ' dim' : ''), `<span class="pm-ficon">${/\.png$/i.test(f.name) ? '🖼' : /\.(pml|py)$/i.test(f.name) ? '📜' : '📄'}</span>${esc(f.name)}`);
      b.type = 'button';
      b.onclick = () => { list.querySelectorAll('.pm-file').forEach(x => x.classList.remove('on')); b.classList.add('on'); field.value = f.name; };
      b.ondblclick = () => { field.value = f.name; d.querySelector('.pm-btn.primary')?.click(); };
      list.appendChild(b);
    }
    if (!files.length) list.appendChild(el('p', 'pm-empty', 'This folder is empty.'));
    const buttons = action ? [['Cancel', null], [label, () => { const v = field.value.trim(); if (!v) return true; return action(/\s/.test(v) ? `"${v}"` : v); }, true]] : [['Close', null, true]];
    const d = this.dialog(title, [where, list, ...(action ? [field] : [])], buttons);
  }

  saveDialog(title, def, action) {
    const field = el('input', 'pm-field');
    field.type = 'text'; field.value = def; field.setAttribute('aria-label', 'File name');
    const where = el('div', 'pm-where', `Save in: <code>${esc(this.s.cwd.replace('/Users/student', '~'))}</code>`);
    this.dialog(title, [where, field], [['Cancel', null], ['Save', () => { const v = field.value.trim(); if (!v) return true; return action(v); }, true]]);
  }

  askDialog(title, label, def, action) {
    const field = el('input', 'pm-field');
    field.type = 'text'; field.value = def ?? ''; field.setAttribute('aria-label', label);
    this.dialog(title, [el('label', 'pm-ask', esc(label)), field], [['Cancel', null], ['OK', () => action(field.value.trim()), true]]);
  }

  exportMolecule() {
    const s = this.s;
    const sel = el('select', 'pm-field');
    sel.setAttribute('aria-label', 'Selection to save');
    for (const n of ['(all)', ...s.order]) sel.appendChild(new Option(n, n));
    const field = el('input', 'pm-field');
    field.type = 'text'; field.value = 'export.pdb'; field.setAttribute('aria-label', 'File name');
    this.dialog('Export Molecule', [el('label', 'pm-ask', 'Selection'), sel, el('label', 'pm-ask', 'File name'), field], [['Cancel', null], ['Save', () => { const v = field.value.trim(); if (!v) return true; const what = sel.value === '(all)' ? 'all' : sel.value; return this.run(`save ${v}, ${what}`); }, true]]);
  }

  // File > Export Image As > PNG (and the Draw/PNG button): size, resolution, ray tracing
  pngDialog({ ray = false } = {}) {
    const wrap = el('div', 'pm-png');
    wrap.innerHTML = `
      <label>Width <input type="number" name="w" value="1200" min="100" max="6000"> px</label>
      <label>Height <input type="number" name="h" value="900" min="100" max="6000"> px</label>
      <label>Resolution <input type="number" name="dpi" value="300" min="72" max="1200"> dpi</label>
      <label class="chk"><input type="checkbox" name="ray"${ray ? ' checked' : ''}> Ray trace</label>
      <label>File name <input type="text" name="f" value="figure.png"></label>`;
    this.dialog('Save PNG image', wrap, [['Cancel', null], ['Save', () => {
      const q = n => wrap.querySelector(`[name=${n}]`);
      const f = q('f').value.trim() || 'figure.png';
      return this.run(`png ${f}, width=${Number(q('w').value) || 1200}, height=${Number(q('h').value) || 900}, dpi=${Number(q('dpi').value) || 300}, ray=${q('ray').checked ? 1 : 0}`);
    }, true]]);
  }

  renamePrompt(name) {
    if (!name) return;
    this.askDialog('Rename', `New name for "${name}"`, name, v => { this.s.renaming = null; if (v && v !== name) return this.run(`set_name ${name}, ${v}`); });
  }

  // the files PyMOL saved in this session, with links to download them
  drawFiles() {
    const s = this.s, box = this.$('.pm-files');
    if (!s.made.length) { box.innerHTML = `<span class="muted">Working folder <code>${esc(s.cwd.replace('/Users/student', '~'))}</code>. Files you save appear here.</span>`; return; }
    box.innerHTML = `<span class="muted">Saved this session:</span> `;
    for (const f of s.made) {
      const a = el('a', 'pm-chip', esc(f.name));
      const url = f.kind === 'png' ? f.data : f.data ? URL.createObjectURL(new Blob([f.data], { type: 'text/plain' })) : null;
      if (url) { a.href = url; a.download = f.name; } else a.removeAttribute('href');
      a.title = f.kind === 'png' && f.width ? `${f.width} x ${f.height} pixels${f.opaque === false ? ', transparent background' : ''}` : f.name;
      box.appendChild(a);
      if (f.kind === 'png' && f.data) {
        const img = el('img', 'pm-thumb');
        img.src = f.data; img.alt = `preview of ${f.name}`;
        a.prepend(img);
      }
      this.onFile?.(f);
    }
  }
}
