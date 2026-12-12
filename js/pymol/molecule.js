// Reads a PDB file into a molecule object for the practice PyMOL. Bonds, secondary structure,
// donors, acceptors and polar contacts come from data/pymol/derived.json, which real PyMOL
// wrote for each course file (tools/make_data.py), so they match what students see in PyMOL.
// A PDB file that is not in that table gets bonds by distance and no secondary structure.
import { isAminoAcid, isSolvent } from './select.js';

const COVALENT = { H: 0.31, C: 0.76, N: 0.71, O: 0.66, S: 1.05, P: 1.07, SE: 1.20 };
export const VDW = { H: 1.2, C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, SE: 1.9 };

export function parsePDB(text) {
  const atoms = [];
  for (const line of String(text).split(/\r?\n/)) {
    const rec = line.slice(0, 6);
    if (rec !== 'ATOM  ' && rec !== 'HETATM') continue;
    const name = line.slice(12, 16).trim();
    let elem = line.slice(76, 78).trim();
    if (!elem) elem = name.replace(/[^A-Za-z]/g, '').slice(0, 1);
    elem = elem.length > 1 ? elem[0].toUpperCase() + elem.slice(1).toLowerCase() : elem.toUpperCase();
    atoms.push({
      het: rec === 'HETATM',
      id: Number(line.slice(6, 11)),
      name,
      alt: line.slice(16, 17).trim(),
      resn: line.slice(17, 20).trim(),
      chain: line.slice(21, 22).trim(),
      resi: (line.slice(22, 26).trim() + line.slice(26, 27).trim()),
      resv: Number(line.slice(22, 26)),
      x: Number(line.slice(30, 38)), y: Number(line.slice(38, 46)), z: Number(line.slice(46, 54)),
      q: line.length > 54 ? Number(line.slice(54, 60)) || 0 : 1,
      b: line.length > 60 ? Number(line.slice(60, 66)) || 0 : 0,
      segi: line.slice(72, 76).trim(),
      elem: elem.toUpperCase() === 'SE' ? 'Se' : elem
    });
  }
  if (!atoms.length) throw new Error('no atoms');
  return atoms;
}

export class Molecule {
  constructor(atoms, derived = null) {
    const n = this.n = atoms.length;
    this.name = atoms.map(a => a.name);
    this.resn = atoms.map(a => a.resn);
    this.resi = atoms.map(a => a.resi);
    this.resv = Int32Array.from(atoms, a => a.resv);
    this.chain = atoms.map(a => a.chain);
    this.segi = atoms.map(a => a.segi);
    this.alt = atoms.map(a => a.alt);
    this.elem = atoms.map(a => a.elem);
    this.b = Float32Array.from(atoms, a => a.b);
    this.q = Float32Array.from(atoms, a => a.q);
    this.id = Int32Array.from(atoms, a => a.id);
    this.hetatm = atoms.map(a => a.het);
    this.coords = new Float32Array(n * 3);
    atoms.forEach((a, i) => { this.coords[3 * i] = a.x; this.coords[3 * i + 1] = a.y; this.coords[3 * i + 2] = a.z; });
    this.polymer = atoms.map(a => isAminoAcid(a.resn) && !a.het);
    this.bb = atoms.map((a, i) => this.polymer[i] && ['N', 'CA', 'C', 'O'].includes(a.name));
    // residues: consecutive atoms with the same chain, resi and resn
    this.resIndex = new Int32Array(n);
    this.residues = []; // [first, last+1]
    for (let i = 0; i < n; i++) {
      if (i === 0 || atoms[i].chain !== atoms[i - 1].chain || atoms[i].resi !== atoms[i - 1].resi || atoms[i].resn !== atoms[i - 1].resn || atoms[i].segi !== atoms[i - 1].segi) this.residues.push([i, i + 1]);
      else this.residues[this.residues.length - 1][1] = i + 1;
      this.resIndex[i] = this.residues.length - 1;
    }
    this.adj = Array.from({ length: n }, () => []);
    if (derived && derived.atoms === n) {
      const bd = derived.bonds;
      for (let k = 0; k < bd.length; k += 2) { this.adj[bd[k]].push(bd[k + 1]); this.adj[bd[k + 1]].push(bd[k]); }
      this.ss = [...derived.ss].map(c => (c === '-' ? '' : c));
      this.donor = new Uint8Array(n); for (const i of derived.donors) this.donor[i] = 1;
      this.acceptor = new Uint8Array(n); for (const i of derived.acceptors) this.acceptor[i] = 1;
      this.polarPairs = derived.polar;
      this.fromPyMOL = true;
    } else {
      this.bondByDistance();
      this.ss = new Array(n).fill('');
      this.donor = Uint8Array.from(atoms, a => (a.elem === 'N' || a.elem === 'O') ? 1 : 0);
      this.acceptor = Uint8Array.from(atoms, a => (a.elem === 'O' || (a.elem === 'N' && a.name !== 'N')) ? 1 : 0);
      this.polarPairs = null;
      this.fromPyMOL = false;
    }
    this.originalCoords = this.coords.slice();
  }

  bondByDistance() {
    const n = this.n, c = this.coords;
    for (let i = 0; i < n; i++) {
      const ri = COVALENT[this.elem[i].toUpperCase()] ?? 0.8;
      for (let j = i + 1; j < Math.min(n, i + 60); j++) {
        const rj = COVALENT[this.elem[j].toUpperCase()] ?? 0.8;
        const dx = c[3 * i] - c[3 * j], dy = c[3 * i + 1] - c[3 * j + 1], dz = c[3 * i + 2] - c[3 * j + 2];
        const d2 = dx * dx + dy * dy + dz * dz, lim = ri + rj + 0.45;
        if (d2 < lim * lim && d2 > 0.16) { this.adj[i].push(j); this.adj[j].push(i); }
      }
    }
  }

  // secondary structure of a residue, read from its CA as PyMOL stores it
  residueSS(r) {
    const [a, b] = this.residues[r];
    for (let i = a; i < b; i++) if (this.name[i] === 'CA') return this.ss[i] || 'L';
    return 'L';
  }
}

export const isSolventResn = isSolvent;
