// Turns a line typed at PyMOL> (or a menu's command string) into calls. Two forms, as in PyMOL:
//   PyMOL command syntax:  show sticks, resi 50        color red, chain B and resi 10-20
//   Python API syntax:     cmd.show("sticks", "resi 50")   util.cbc("3evg")   (what the menus run)
// Several statements can be joined with ";".

export function splitTop(text, sep) {
  const out = [];
  let depth = 0, q = null, cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (q.length === 3) { if (text.startsWith(q, i)) { cur += q; i += 2; q = null; } else cur += c; continue; }
      cur += c; if (c === '\\' && i + 1 < text.length) { cur += text[++i]; continue; } if (c === q) q = null; continue;
    }
    if (text.startsWith("'''", i) || text.startsWith('"""', i)) { q = text.slice(i, i + 3); cur += q; i += 2; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    if (c === ')' || c === ']' || c === '}') depth--;
    if (c === sep && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

export const unquote = s => {
  const t = String(s ?? '').trim();
  if (t.length >= 6 && (t.startsWith("'''") || t.startsWith('"""')) && t.endsWith(t.slice(0, 3))) return t.slice(3, -3);
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0]) return t.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  return t;
};

// Python literal, as far as menus and students need: strings, numbers, True/False/None, lists.
function pyValue(s) {
  const t = s.trim();
  if (/^(["']).*\1$/s.test(t)) return unquote(t);
  if (/^-?\d+(\.\d*)?(e-?\d+)?$/i.test(t) || /^-?\.\d+$/.test(t)) return Number(t);
  if (t === 'True') return 1;
  if (t === 'False') return 0;
  if (t === 'None') return null;
  if (/^\(.*\)$/s.test(t) && splitTop(t.slice(1, -1), ',').length === 1) return pyValue(t.slice(1, -1));
  if (/^\[.*\]$/s.test(t)) return splitTop(t.slice(1, -1), ',').filter(x => x.trim()).map(pyValue);
  return { raw: t };
}

export function parseStatement(stmt) {
  const s = stmt.trim();
  if (!s) return null;
  if (s.startsWith('#')) return { form: 'comment' };
  if (s.startsWith('@')) return { form: 'cmd', name: '@', args: [s.slice(1).trim()], kw: {}, text: s };
  if (s.startsWith('/')) return { form: 'python', text: s.slice(1) };
  const py = /^(cmd|util|preset|cmd\.get_wizard\(\))\.([A-Za-z_]\w*)\s*\((.*)\)\s*$/s.exec(s);
  if (py) {
    const args = [], kw = {};
    if (py[3].trim()) for (const part of splitTop(py[3], ',')) {
      const m = /^\s*([A-Za-z_]\w*)\s*=(?!=)(.*)$/s.exec(part);
      if (m) kw[m[1]] = pyValue(m[2]);
      else args.push(pyValue(part));
    }
    const ns = py[1] === 'cmd.get_wizard()' ? 'wizard' : py[1];
    return { form: 'py', ns, name: ns === 'cmd' ? py[2] : `${ns}.${py[2]}`, args, kw, text: s };
  }
  if (/^print\s*\(/.test(s) || /^[A-Za-z_]\w*\s*=/.test(s) || /^(import|from|for|if|def)\b/.test(s)) return { form: 'python', text: s };
  const m = /^([A-Za-z_][\w.]*)(.*)$/s.exec(s);
  if (!m) return { form: 'python', text: s };
  let name = m[1], rest = m[2];
  // "util.cbc" typed without brackets runs util.cbc() in PyMOL too
  if (rest.trim() && !/^[\s,]/.test(rest)) return { form: 'python', text: s };
  const args = [], kw = {};
  if (rest.trim()) {
    for (const part of splitTop(rest.replace(/^\s*,?/, ''), ',')) {
      const k = /^\s*([A-Za-z_]\w*)\s*=(?!=)(.*)$/s.exec(part);
      if (k) kw[k[1]] = k[2].trim();
      else args.push(part.trim());
    }
  }
  return { form: 'cmd', name, args, kw, text: s };
}

export function parseLine(line) {
  return splitTop(String(line), ';').map(parseStatement).filter(Boolean);
}
