"""Record real PyMOL results for the practice PyMOL.

Run with real open-source PyMOL (pip install pymol-open-source):
    python tools/make_reference.py

Writes
  data/pymol/aligns.json  align/super results for the course files, used by the
                          practice PyMOL so its numbers match real PyMOL exactly
  tests/reference.json    numbers the test suite compares against

Each case runs in a fresh PyMOL process so printed output is captured as is.
"""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FILES = os.path.join(ROOT, 'data', 'files')

PAIRS = [('il15_design24_af2', 'il15_design24'), ('il15_design24', 'il15_design24_af2'),
         ('il15_design13_af2', 'il15_design13'), ('il15_design13', 'il15_design13_af2'),
         ('il15_design13', 'il15_design24'), ('il15_design24', 'il15_design13')]
SELS = ['{o}', '{o} and chain A', '{o} and chain B', 'polymer and name CA and ({o})',
        '{o} and name CA', '{o} and chain A and name CA', '{o} and chain B and name CA']

CHILD = r'''
import json, sys
from pymol import cmd
spec = json.loads(sys.argv[-1])
out = []
for case in spec['cases']:
    cmd.reinitialize()
    for f in spec['files']:
        cmd.load(f)
    m, t = case['mobile'], case['target']
    mi = []; cmd.iterate(m, 'mi.append(index-1)', space={'mi': mi})
    ti = []; cmd.iterate(t, 'ti.append(index-1)', space={'ti': ti})
    print('@@BEGIN', flush=True)
    fn = cmd.align if case['kind'] == 'align' else cmd.super
    r = fn(m, t, quiet=0, object='aln_tmp')
    print('@@END', flush=True)
    raw = cmd.get_raw_alignment('aln_tmp')
    pairs = []
    for a, b in raw:
        d = dict([a, b])
        mo = case['mobileObj']; to = case['targetObj']
        if mo in d and to in d: pairs.append([d[mo] - 1, d[to] - 1])
    out.append({'result': list(r), 'mi': mi, 'ti': ti, 'pairs': pairs})
print('@@JSON' + json.dumps(out))
'''

def compress(a):
    out = []; k = 0
    while k < len(a):
        j = k
        while j + 1 < len(a) and a[j + 1] == a[j] + 1: j += 1
        out.append(f'{a[k]}-{a[j]}' if j > k else f'{a[k]}'); k = j + 1
    return ','.join(out)

def run_pair(mob, tar):
    cases = []
    for kind in ('align', 'super'):
        for s in SELS:
            cases.append({'kind': kind, 'mobile': s.format(o=mob), 'target': s.format(o=tar), 'mobileObj': mob, 'targetObj': tar})
    spec = {'files': [os.path.join(FILES, tar + '.pdb'), os.path.join(FILES, mob + '.pdb')], 'cases': cases}
    with tempfile.NamedTemporaryFile('w', suffix='.py', delete=False) as fh:
        fh.write(CHILD); script = fh.name
    p = subprocess.run(['pymol', '-cq', script, '--', json.dumps(spec)], capture_output=True, text=True)
    os.unlink(script)
    text = p.stdout
    blocks = text.split('@@BEGIN')[1:]
    data = json.loads(text.split('@@JSON')[1])
    res = []
    for case, block, d in zip(cases, blocks, data):
        lines = [l for l in block.split('@@END')[0].split('\n') if l.strip() and 'aln_tmp' not in l]
        rmsd, n = d['result'][0], d['result'][1]
        res.append({'kind': case['kind'], 'mobileSel': case['mobile'], 'targetSel': case['target'],
                    'mobileFile': mob + '.pdb', 'targetFile': tar + '.pdb',
                    'mobile': compress(d['mi']), 'target': compress(d['ti']), 'cycles': 5, 'cutoff': 2.0,
                    'rmsd': round(rmsd, 4), 'n': n, 'result': [round(x, 4) if isinstance(x, float) else x for x in d['result']],
                    'lines': lines, 'pairsMobile': compress([a for a, b in d['pairs']]), 'pairsTarget': compress([b for a, b in d['pairs']])})
        assert [a for a, b in d['pairs']] == sorted(a for a, b in d['pairs'])
        print(f"{case['kind']:5s} {case['mobile']:45s} -> {case['target']:45s} rmsd {rmsd:7.3f} n {n:5d} pairs {len(d['pairs'])}", file=sys.stderr)
    return res

SELS_REF = ['resi 50 around 5', 'resi 50 expand 5', 'name CA within 4 of resi 50', 'resi 50 around 3.8', 'chain A', 'chain B', 'segi A', 'resi 50',
    't and resi 50', 'd and chain B and resi 1-5', 'name C*', 'name *A', 'resn T*', 'resi 1*', 'resi 5:7', 'b=0', 'b = 51.2', 'first chain B', 'd', 't or d', 't & d', '!t',
    'byobj resi 50', 'bc. resi 50', '* and name CA', 'd* and name CA', '%t', 'name CA+CB and resi 50-52', 'pol.', 'id 1', 'id 1+2+3', 'index 1-10', 'resn ala', 'resn ALA+gly',
    'chain A+B', 'ss S and d', 't and (byres resi 50 and name CA)', 't and ((byres resi 50) and name CA)', 't and (not resi 50 and name CA)', 't and (resi 50 around 5 and name CA)',
    't and (resi 50 and name CA around 5)', 't and (name CA and not resi 50 around 5)', 't and (resi 50 or resi 60 and name CA)', 't and (byres name CA within 5 of resi 50)',
    't and (resi 50 expand 2)', 't and (byres resi 50 around 4)', 't and bb.', 't and sc.', 't and donors', 't and acceptors', 't and ss h', "t and ss ''", 't and b > 60', 't and b<30',
    't and /t//A/50/CA', 't///50/', 't and 50/CA', 't and (resi 50 gap 2)', 't and (resi 50 beyond 3 of resi 51)', 't and (bound_to resi 50 and name CA)', 't and neighbor (resi 50 and name CA)',
    't and x>-90', 't and vis', "name CA+C1*+C1' and (byres(t and resi 50))", 't and resi 61+146+181+217', 'byres (t within 5 of (t and resi 61+146+181+217)) and not (t and resi 61+146+181+217)',
    'byres (d and chain A within 4 of d and chain B)', 'byres (d and chain A within 4 of d and chain B) and resi 43+58+62-66+88+104+106 and name CA']

def reference():
    from pymol import cmd
    cmd.reinitialize()
    cmd.load(os.path.join(FILES, '3evg.pdb'), 't')
    cmd.load(os.path.join(FILES, 'il15_design24.pdb'), 'd')
    counts = {q: cmd.count_atoms(q) for q in SELS_REF}
    one = lambda r, n: f't and resi {r} and name {n}'
    meas = {
        'distance K181NZ-E217OE2': cmd.get_distance(one(181, 'NZ'), one(217, 'OE2')),
        'distance K181NZ-E217OE1': cmd.get_distance(one(181, 'NZ'), one(217, 'OE1')),
        'distance K61NZ-D146OD1': cmd.get_distance(one(61, 'NZ'), one(146, 'OD1')),
        'angle 146': cmd.get_angle(one(146, 'N'), one(146, 'CA'), one(146, 'C')),
        'phi 146': cmd.get_dihedral(one(145, 'C'), one(146, 'N'), one(146, 'CA'), one(146, 'C')),
        'psi 146': cmd.get_dihedral(one(146, 'N'), one(146, 'CA'), one(146, 'C'), one(147, 'N')),
    }
    polar = {}
    def dashes(name):
        for n in cmd.get_session(name)['names']:
            if n and n[0] == name:
                return len(n[5][2][0][1]) // 6
        return 0
    for name, a, b in [('all3evg', 't', 't'), ('hb61', 't and resi 61', 't'), ('hb146', 't and resi 146', 't'), ('hb181', 't and resi 181', 't'), ('hb217', 't and resi 217', 't'), ('ifc', 'd and chain A', 'd and chain B')]:
        cmd.distance(name, a, b, mode=2)
        polar[name] = dashes(name)
    sp = {'vals': []}
    cmd.load(os.path.join(FILES, 'il15_design24_af2.pdb'), 'af')
    cmd.iterate('af', 'vals.append(b)', space=sp)
    return {'pymol': cmd.get_version()[0], 'counts': counts, 'measure': meas, 'polar': polar, 'af2_b_range': [min(sp['vals']), max(sp['vals'])]}

def main():
    ref = reference()
    with open(os.path.join(ROOT, 'tests', 'reference.json'), 'w') as fh:
        json.dump(ref, fh, indent=1)
    print('reference:', len(ref['counts']), 'selection counts, PyMOL', ref['pymol'], file=sys.stderr)
    allres = []
    for mob, tar in PAIRS: allres += run_pair(mob, tar)
    with open(os.path.join(ROOT, 'data', 'pymol', 'aligns.json'), 'w') as fh:
        json.dump(allres, fh, separators=(',', ':'))
    print('aligns:', len(allres), file=sys.stderr)

if __name__ == '__main__':
    main()
