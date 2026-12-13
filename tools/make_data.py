# Builds the course files and the lookup tables the practice PyMOL uses, with REAL PyMOL.
#
#   pip install pymol-open-source        (or conda install -c conda-forge pymol-open-source)
#   python tools/make_data.py SOURCE_DIR
#
# SOURCE_DIR holds the original structures, copied from the other MIP 662 sites:
#   target.pdb                          bindcraft-visualizer/data/3evg_apo/target.pdb
#   binder_il15_faceA_24.cif            rfd4-visualizer/data/binder_il15_faceA/
#   binder_il15_faceA_24_refolded.cif   (the AF2 refold of the same design)
#   binder_il15_faceA_13.cif, binder_il15_faceA_13_refolded.cif
#
# It writes:
#   data/files/*.pdb        the files students download and load (also loaded by the practice PyMOL)
#   data/pymol/derived.json what PyMOL itself works out for each file: bonds, secondary structure
#                           (dss), donors and acceptors, and every polar contact (dist mode=2)
#   data/pymol/pymol.json   colors, setting defaults, spectrum palettes, the menus from PyMOL's own
#                           menu.py and _gui.py, and the help text of the commands the site knows
import json, os, sys, re
import pymol
pymol.finish_launching(['pymol', '-cq'])
from pymol import cmd, menu, _gui

src = sys.argv[1] if len(sys.argv) > 1 else '.'
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
files_dir = os.path.join(root, 'data/files')
out_dir = os.path.join(root, 'data/pymol')
os.makedirs(files_dir, exist_ok=True)
os.makedirs(out_dir, exist_ok=True)

# ------------------------------------------------------------------ 1. course files
# The RFD4 files number IL-15 from 1. We put back the numbering of Brian's IL-15 model
# (residues 17 to 133), so Face A residues (43, 58, 62-66, 88, 104, 106) mean the same thing here.
def build(source, out, renumber_a=0):
    cmd.reinitialize()
    cmd.load(os.path.join(src, source), 'm')
    cmd.remove('hydro')
    if renumber_a:
        cmd.alter('chain A', 'resv = resv + %d' % renumber_a)
    cmd.sort()
    cmd.save(os.path.join(files_dir, out), 'm')

build('target.pdb', '3evg.pdb')
build('binder_il15_faceA_24.cif', 'il15_design24.pdb', 16)
build('binder_il15_faceA_24_refolded.cif', 'il15_design24_af2.pdb', 16)
build('binder_il15_faceA_13.cif', 'il15_design13.pdb', 16)
build('binder_il15_faceA_13_refolded.cif', 'il15_design13_af2.pdb', 16)
COURSE = ['3evg.pdb', 'il15_design24.pdb', 'il15_design24_af2.pdb', 'il15_design13.pdb', 'il15_design13_af2.pdb']

# ------------------------------------------------------------------ 2. what PyMOL works out per file
def file_order(path):
    """PDB serial number -> position in the file, which is the order the browser reads atoms."""
    ids = []
    for line in open(path):
        if line.startswith(('ATOM  ', 'HETATM')):
            ids.append(int(line[6:11]))
    return {v: i for i, v in enumerate(ids)}, len(ids)

derived = {}
for f in COURSE:
    path = os.path.join(files_dir, f)
    order, n = file_order(path)
    cmd.reinitialize()
    obj = os.path.splitext(f)[0]
    cmd.load(path, obj)
    assert cmd.count_atoms(obj) == n, f
    model = cmd.get_model(obj)
    pos = [order[a.id] for a in model.atom]       # model index -> file index
    bonds = sorted((min(pos[b.index[0]], pos[b.index[1]]), max(pos[b.index[0]], pos[b.index[1]])) for b in model.bond)
    ss = ['-'] * n
    space = {'out': []}
    cmd.iterate(obj, 'out.append((ID, ss))', space=space)
    for i, s in space['out']:
        ss[order[i]] = s or '-'
    def ids_of(sel):
        sp = {'out': []}
        cmd.iterate(sel, 'out.append(ID)', space=sp)
        return sorted(order[i] for i in sp['out'])
    # every polar contact in the object, as PyMOL finds them (dist mode=2, default settings)
    cmd.distance('pc', obj, obj, mode=2)
    xyz = {}
    sp = {'out': []}
    cmd.iterate_state(1, obj, 'out.append((ID, x, y, z))', space=sp)
    for i, x, y, z in sp['out']:
        xyz[(round(x, 3), round(y, 3), round(z, 3))] = order[i]
    sess = cmd.get_session('pc')
    pairs = []
    for entry in sess['names']:
        if entry and entry[0] == 'pc':
            dset = entry[5][2][0]
            coords = dset[1]
            for k in range(0, len(coords), 6):
                a = xyz[tuple(round(v, 3) for v in coords[k:k + 3])]
                b = xyz[tuple(round(v, 3) for v in coords[k + 3:k + 6])]
                pairs.append((min(a, b), max(a, b)))
    pairs = sorted(set(pairs))
    derived[f] = {
        'atoms': n,
        'bonds': [x for p in bonds for x in p],
        'ss': ''.join(ss),
        'donors': ids_of(obj + ' and donors'),
        'acceptors': ids_of(obj + ' and acceptors'),
        'polar': [x for p in pairs for x in p],
    }
    print(f, n, 'atoms', len(bonds), 'bonds', len(pairs), 'polar contacts')

json.dump(derived, open(os.path.join(out_dir, 'derived.json'), 'w'), separators=(',', ':'))

# ------------------------------------------------------------------ 3. colors, settings, palettes
cmd.reinitialize()
colors = {}
for name, idx in cmd.get_color_indices():
    r, g, b = cmd.get_color_tuple(idx)
    colors[name] = [idx, round(r, 4), round(g, 4), round(b, 4)]
# the grey ramp (grey00 to grey99) has indices of its own that get_color_indices leaves out
for k in range(100):
    for name in ('grey%02d' % k, 'gray%02d' % k):
        try:
            idx = cmd.get_color_index(name)
        except Exception:
            continue
        if idx is None or idx < 0 or name in colors:
            continue
        r, g, b = cmd.get_color_tuple(idx)
        colors[name] = [idx, round(r, 4), round(g, 4), round(b, 4)]
# the colors new objects get for their carbons, in load order
auto = []
cmd.load(os.path.join(files_dir, '3evg.pdb'), 'probe')
for i in range(12):
    cmd.create('auto%d' % i, 'probe')  # create does not take a new color, load does
cmd.reinitialize()
for i in range(12):
    cmd.load(os.path.join(files_dir, '3evg.pdb'), 'auto%d' % i)
    sp = {'out': []}
    cmd.iterate('auto%d and name CA and resi 8' % i, 'out.append(color)', space=sp)
    auto.append(sp['out'][0])
sp = {'out': []}
cmd.iterate('auto0 and resi 8', 'out.append((elem, color))', space=sp)
element_colors = {e: c for e, c in sp['out'] if e != 'C'}
for e in ['H', 'S', 'P', 'SE', 'FE', 'ZN', 'MG', 'CA', 'NA', 'CL']:
    element_colors.setdefault(e, cmd.get_color_index('atomic') if False else None)
# PyMOL colors other elements through "atomic": ask it directly
cmd.reinitialize()
cmd.pseudoatom('el', elem='S'); cmd.color('atomic', 'el'); sp = {'out': []}; cmd.iterate('el', 'out.append(color)', space=sp)
element_colors['S'] = sp['out'][0]
cmd.alter('el', 'elem="H"'); cmd.color('atomic', 'el'); sp = {'out': []}; cmd.iterate('el', 'out.append(color)', space=sp)
element_colors['H'] = sp['out'][0]
element_colors = {k: v for k, v in element_colors.items() if v is not None}

# spectrum palettes, sampled at 101 points from b = 0 to 100
palettes = {}
cmd.reinitialize()
for i in range(101):
    cmd.pseudoatom('pal', pos=[i, 0, 0], b=i, name='P%d' % i, resi=str(i + 1))
for p in ['rainbow', 'blue_red', 'blue_white_red', 'red_white_blue', 'blue_green', 'green_red', 'red_blue',
          'red_yellow', 'yellow_red', 'blue_yellow', 'cyan_white_magenta', 'magenta_cyan', 'green_white_magenta',
          'blue_white_magenta', 'rainbow_rev', 'red_green', 'yellow_blue', 'white_blue', 'blue_white', 'red_white', 'white_red']:
    try:
        cmd.spectrum('b', p, 'pal', minimum=0, maximum=100)
    except Exception:
        continue
    sp = {'out': []}
    cmd.iterate('pal', 'out.append(color)', space=sp)
    palettes[p] = ['%02x%02x%02x' % tuple(int(round(255 * v)) for v in cmd.get_color_tuple(c)) for c in sp['out']]

setting_names = ['bg_rgb', 'transparency', 'cartoon_transparency', 'stick_transparency', 'sphere_transparency',
                 'stick_radius', 'sphere_scale', 'label_size', 'label_color', 'ray_opaque_background',
                 'opaque_background', 'seq_view', 'mouse_selection_mode', 'orthoscopic', 'depth_cue', 'dash_color',
                 'dash_gap', 'dash_width', 'dash_radius', 'cartoon_fancy_helices', 'cartoon_color', 'surface_color',
                 'surface_quality', 'ray_trace_mode', 'ray_shadows', 'antialias', 'valence', 'line_width',
                 'cartoon_side_chain_helper', 'h_bond_cutoff_center', 'h_bond_cutoff_edge', 'h_bond_max_angle',
                 'label_font_id', 'label_position', 'field_of_view', 'specular', 'ambient', 'fog_start',
                 'cartoon_oval_length', 'cartoon_tube_radius', 'cartoon_putty_radius', 'cartoon_loop_radius',
                 'ribbon_width', 'mesh_width', 'dot_density', 'sphere_quality', 'stick_quality', 'ray_trace_frames',
                 'internal_gui', 'internal_feedback', 'auto_zoom', 'retain_order', 'pdb_retain_ids', 'ignore_case',
                 'auto_show_classified', 'two_sided_lighting', 'cartoon_discrete_colors', 'transparency_mode',
                 'image_dots_per_inch', 'ray_trace_color', 'ray_trace_gain', 'light_count', 'cartoon_cylindrical_helices',
                 'cartoon_highlight_color', 'spec_reflect', 'shininess', 'cartoon_smooth_loops', 'cartoon_flat_sheets',
                 'label_outline_color', 'float_labels', 'stick_ball', 'stick_ball_ratio', 'nb_spheres_size', 'dot_width',
                 'mesh_color', 'cartoon_putty_scale_min', 'cartoon_putty_scale_max', 'sculpting', 'seq_view_format']
settings = {}
for s in sorted(set(setting_names) | set(cmd.setting.get_name_list())):
    try:
        idx = cmd.setting._get_index(s)
        settings[s] = {'value': cmd.get(s), 'type': cmd.get_setting_tuple(s)[0]}
    except Exception:
        pass

# ------------------------------------------------------------------ 4. menus, from PyMOL itself
cmd.reinitialize()
cmd.load(os.path.join(files_dir, '3evg.pdb'), 'ZZOBJ')
cmd.load(os.path.join(files_dir, '3evg.pdb'), 'ZZOTHER')
cmd.select('ZZSEL', 'ZZOBJ and resi 50')
cmd.distance('ZZDIST', 'ZZOBJ and resi 50 and name CA', 'ZZOBJ and resi 60 and name CA')

def conv(m):
    out = []
    for it in m:
        kind, label = it[0], it[1]
        act = it[2] if len(it) > 2 else None
        if isinstance(act, (list, tuple)):
            out.append([kind, label, conv(act)])
        else:
            out.append([kind, label, act if isinstance(act, str) else ('' if act is None else '<python>')])
    return out

panel = {}
for name in ['mol_action', 'mol_show', 'mol_hide', 'mol_color', 'mol_labels']:
    panel[name + '|obj'] = conv(getattr(menu, name)(cmd, 'ZZOBJ'))
for name in ['sele_action', 'mol_show', 'mol_hide', 'mol_color', 'mol_labels']:
    panel[name + '|sele'] = conv(getattr(menu, name)(cmd, 'ZZSEL'))
for name in ['all_action', 'mol_show', 'mol_hide', 'mol_color', 'mol_labels']:
    panel[name + '|all'] = conv(getattr(menu, name)(cmd, 'all'))
for name in ['simple_action', 'measurement_show', 'measurement_hide', 'measurement_color']:
    try:
        panel[name + '|dist'] = conv(getattr(menu, name)(cmd, 'ZZDIST'))
    except Exception as e:
        print('menu', name, e)

class Dummy:
    def __getattr__(self, k):
        return lambda *a, **kw: None
main = _gui.PyMOLDesktopGUI.get_menudata(Dummy(), cmd)
def conv_main(m):
    out = []
    for it in m:
        it = list(it)
        if it[0] == 'menu':
            out.append(['menu', it[1], conv_main(it[2])])
        else:
            out.append([x if isinstance(x, (str, int, float)) or x is None else '<python>' for x in it])
    return out
mainmenu = conv_main(main)

# ------------------------------------------------------------------ 5. help text
HELP = ['load', 'fetch', 'delete', 'show', 'hide', 'as', 'show_as', 'color', 'bg_color', 'set', 'get', 'unset', 'select', 'deselect',
        'enable', 'disable', 'set_name', 'create', 'extract', 'remove', 'orient', 'zoom', 'center', 'reset', 'turn', 'distance',
        'angle', 'dihedral', 'get_distance', 'get_angle', 'get_dihedral', 'count_atoms', 'label', 'align', 'spectrum', 'dss',
        'png', 'ray', 'save', 'get_view', 'set_view', 'scene', 'help', 'iterate', 'cd', 'pwd', 'ls', 'log_open', 'log_close',
        'run', 'rock', 'rename', 'get_chains', 'get_fastastr', 'cartoon', 'h_add', 'pseudoatom', 'reinitialize',
        'sort', 'alter', 'rms_cur', 'super', 'cealign', 'mset', 'mplay', 'mstop', 'wizard', 'unpick', 'clip', 'move', 'rotate',
        'color_deep', 'set_color', 'feedback', 'refresh']
helptext = {}
for c in HELP:
    fn = getattr(cmd, c, None)
    if fn is not None and fn.__doc__:
        helptext[c] = fn.__doc__.rstrip()
# Typed names that run another function, e.g. "as" runs cmd.show_as. help uses the typed name.
for k, v in cmd.keyword.items():
    if k not in helptext and getattr(v[0], '__doc__', None) and v[0].__name__ in HELP:
        helptext[k] = v[0].__doc__.rstrip()

json.dump({
    'version': cmd.get_version()[0],
    'colors': colors, 'autoColors': auto, 'elementColors': element_colors, 'colorCycle': [26, 5, 154, 6, 9, 29, 11, 13, 10, 5262, 12, 36, 5271, 124, 17, 18, 5270, 20, 5272, 52],
    'palettes': palettes, 'settings': settings, 'panelMenus': panel, 'mainMenu': mainmenu, 'help': helptext, 'commands': sorted(k for k in cmd.keyword.keys() if not k.startswith('_')),
}, open(os.path.join(out_dir, 'pymol.json'), 'w'), separators=(',', ':'))
print('wrote data/pymol/pymol.json with', len(colors), 'colors,', len(palettes), 'palettes,', len(settings), 'settings,', len(helptext), 'help pages')
