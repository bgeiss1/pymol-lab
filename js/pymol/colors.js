// PyMOL's named colors, element colors and spectrum palettes, read from data/pymol/pymol.json
// (written by real PyMOL in tools/make_data.py).
let P = null;
let byIndex = new Map();

export function setPyMOLData(data) {
  P = data;
  byIndex = new Map();
  for (const [name, [idx, r, g, b]] of Object.entries(P.colors)) if (!byIndex.has(idx)) byIndex.set(idx, { name, rgb: toRGB(r, g, b) });
}
export const pymolData = () => P;

const toRGB = (r, g, b) => (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
export const hex = rgb => '#' + (rgb >>> 0).toString(16).padStart(6, '0').slice(-6);

// A color as the user types it: a name, a PyMOL color number, 0xRRGGBB, or [r, g, b] (0 to 1).
// Returns { rgb, name } or null when PyMOL would say "Unknown color".
export function resolveColor(text) {
  if (text === undefined || text === null) return null;
  if (Array.isArray(text) && text.length === 3) return { rgb: toRGB(...text.map(Number)), name: null };
  let t = String(text).trim().replace(/^["']|["']$/g, '');
  const low = t.toLowerCase();
  if (/^0x[0-9a-f]{6}$/i.test(t)) return { rgb: parseInt(t.slice(2), 16), name: null };
  if (/^\[.*\]$/.test(t)) { const v = t.slice(1, -1).split(',').map(Number); if (v.length === 3 && v.every(Number.isFinite)) return { rgb: toRGB(...v), name: null }; }
  if (/^-?\d+$/.test(t)) { const c = byIndex.get(Number(t)); return c ? { rgb: c.rgb, name: c.name } : null; }
  const c = P.colors[low];
  if (c) return { rgb: toRGB(c[1], c[2], c[3]), name: low };
  return null;
}
export const colorByIndex = idx => byIndex.get(idx)?.rgb ?? 0xffffff;
export const colorNameByIndex = idx => byIndex.get(idx)?.name ?? String(idx);

// The carbon color a newly loaded object gets (PyMOL steps through these in load order).
export function autoColor(k) {
  const list = P.autoColors;
  return colorByIndex(list[k % list.length]);
}

// "color atomic": nitrogen blue, oxygen red and so on; carbon is left alone by the caller.
export function elementColor(elem) {
  const e = String(elem).toUpperCase();
  const idx = P.elementColors[e];
  if (idx !== undefined) return colorByIndex(idx);
  const extra = { P: [1, 0.5, 0], SE: [1, 0.63, 0], FE: [0.88, 0.4, 0.2], ZN: [0.49, 0.5, 0.69], MG: [0.54, 1, 0], CA: [0.24, 1, 0], NA: [0.67, 0.36, 0.95], CL: [0.12, 0.94, 0.12] }[e];
  return extra ? toRGB(...extra) : 0xffffff;
}

export const PALETTES = () => Object.keys(P.palettes);
// value in 0..1 along a palette; PyMOL's palettes sampled at 101 points
export function paletteColor(name, t) {
  const pal = P.palettes[name];
  if (!pal) return null;
  const k = Math.max(0, Math.min(100, Math.round(t * 100)));
  return parseInt(pal[k], 16);
}

// PyMOL's chain color cycle (util.cbc)
export const cycleColor = k => colorByIndex(P.colorCycle[k % P.colorCycle.length]);

export function nearestColorName(rgb) {
  let best = null, bd = Infinity;
  for (const [idx, c] of byIndex) {
    if (idx < 0) continue;
    const dr = ((c.rgb >> 16) & 255) - ((rgb >> 16) & 255), dg = ((c.rgb >> 8) & 255) - ((rgb >> 8) & 255), db = (c.rgb & 255) - (rgb & 255);
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) { bd = d; best = c.name; }
  }
  return best;
}
