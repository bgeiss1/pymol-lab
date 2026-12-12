// How a student finishes each exercise, step by step. The tests run these through the engine
// (tests/run.mjs) and through the real page in a browser (tests/walk.mjs).
//   type:  text typed at PyMOL>
//   main:  a menu bar path. cmd is what that item runs (null for the dialogs PyMOL opens).
//   panel: an object panel button (A S H L C) on a row, then a menu path. cmd is what it runs.
//   button: one of the buttons beside the output box
//   name:  a click on an object's name in the panel
//   seq:   a click on a residue in the sequence viewer
//   atom:  a click on an atom in the 3D view (the browser test clicks it through the page)
//   dialog: fill in the dialog the last step opened, then press its main button
//   wizard: a button in the Measurement wizard panel
// answers: the right answers to the exercise's questions, in order.
export const SOLUTIONS = {
  'window/look': { steps: [{ button: 'Reset', cmd: 'reset' }, { type: 'orient' }], answers: ['3evg'] },
  'window/toggle': { steps: [{ name: '3evg', cmd: 'disable 3evg' }, { name: '3evg', cmd: 'enable 3evg' }, { type: 'disable 3evg' }, { type: 'enable 3evg' }] },
  'window/help': { steps: [{ type: 'help show' }, { type: 'help as' }], answers: ['as draws the new representation and hides all the others on those atoms'] },

  'files/where': { steps: [{ type: 'pwd' }, { type: 'ls' }], answers: [5, 'pymol'] },
  'files/open': { steps: [{ main: ['File', 'Open...'], cmd: 'load 3evg.pdb', dialog: { pick: '3evg.pdb' } }] },
  'files/load': { steps: [{ type: 'load il15_design24.pdb, design24' }, { type: 'util.cbc' }], answers: [2] },
  'files/rename': { steps: [{ panel: ['3evg', 'A', 'rename object'], cmd: 'set_name 3evg, mtase', dialog: { value: 'mtase' } }, { type: 'delete il15_design24' }] },

  'reps/menus': { steps: [{ panel: ['3evg', 'H', 'everything'], cmd: 'cmd.hide("everything","3evg")' }, { panel: ['3evg', 'S', 'cartoon'], cmd: 'cmd.show("cartoon"   ,"3evg")' }, { panel: ['3evg', 'S', '  lines'], cmd: 'cmd.show("lines"     ,"3evg")' }] },
  'reps/typed': { steps: [{ type: 'hide everything' }, { type: 'show cartoon' }, { type: 'show sticks, resi 61+146+181+217' }], answers: ['ASP'] },
  'reps/surface': { steps: [{ type: 'show surface' }, { main: ['Setting', 'Transparency', 'Surface', '50%'], cmd: 'set transparency, 0.5' }] },

  'color/chains': { steps: [{ panel: ['il15_design24', 'C', 'by chain', 'by chain'], cmd: 'util.color_chains("(il15_design24)",_self=cmd)' }, { main: ['Display', 'Background', 'White'], cmd: 'set bg_rgb, 0' }] },
  'color/typed': { steps: [{ type: 'color marine, chain A' }, { type: 'color orange, chain B' }, { type: 'util.cnc' }, { type: 'show sticks' }] },
  'color/plddt': { steps: [{ type: 'spectrum b, red_white_blue' }], answers: [27.8, 'Chain A, IL-15'] },

  'select/seq': { steps: [{ main: ['Display', 'Sequence'], cmd: 'set seq_view, 1' }, { seq: ['3evg', 61] }, { seq: ['3evg', 146] }, { seq: ['3evg', 181] }] },
  'select/named': { steps: [{ type: 'select tetrad, resi 61+146+181+217' }, { panel: ['tetrad', 'S', '  sticks'], cmd: 'cmd.show("sticks"    ,"tetrad")' }], answers: [35] },
  'select/pocket': { steps: [{ type: 'select pocket, byres (3evg within 5 of tetrad) and not tetrad' }, { type: 'count_atoms pocket and name CA' }], answers: [31] },
  'select/labels': { steps: [{ panel: ['tetrad', 'L', 'residues'], cmd: 'cmd.label(\'\'\'(name CA+C1*+C1\' and (byres(tetrad)))\'\'\',\'\'\'"%s-%s"%(resn,resi)\'\'\')' }] },

  'measure/wizard': { steps: [{ main: ['Wizard', 'Measurement'], cmd: 'wizard measurement' }, { atom: ['3evg', 'resi 181 and name NZ'] }, { atom: ['3evg', 'resi 217 and name OE2'] }, { wizard: 'Done', cmd: 'cmd.set_wizard()' }], answers: ['measure01'] },
  'measure/typed': { steps: [{ type: 'distance sb1, resi 181 and name NZ, resi 217 and name OE1' }, { type: 'distance sb2, resi 181 and name NZ, resi 217 and name OE2' }, { type: 'get_distance resi 181 and name NZ, resi 217 and name OE2' }], answers: [3.46, 'Yes'] },
  'measure/angles': { steps: [{ type: 'angle a146, resi 146 and name N, resi 146 and name CA, resi 146 and name C' }, { type: 'get_dihedral resi 145 and name C, resi 146 and name N, resi 146 and name CA, resi 146 and name C' }], answers: [111, -120] },

  'polar/menu': { steps: [{ panel: ['3evg', 'A', 'find', 'polar contacts', 'within selection'], cmd: null }], answers: ['Backbone N and O atoms of helices and strands'] },
  'polar/tetrad': { steps: [{ type: 'distance hb61, resi 61, 3evg, mode=2' }, { type: 'distance hb217, resi 217, 3evg, mode=2' }], answers: [4, 4] },

  'interface/figure': { steps: [{ type: 'hide everything' }, { type: 'show surface, chain A' }, { type: 'show cartoon, chain B' }, { type: 'util.cbc' }] },
  'interface/residues': { steps: [{ type: 'select interface, byres (chain A within 4 of chain B)' }, { type: 'color yellow, interface' }, { type: 'count_atoms interface and name CA' }, { type: 'count_atoms interface and resi 43+58+62-66+88+104+106 and name CA' }], answers: [19, 9, 'Yes, it covers Face A'] },
  'interface/contacts': { steps: [{ panel: ['il15_design24', 'A', 'find', 'polar contacts', 'between chains'], cmd: 'util.interchain_distances("il15_design24_interchain_polar","il15_design24",mode=2)' }, { type: 'show sticks, byres (chain A within 4 of chain B) or byres (chain B within 4 of chain A)' }], answers: [10] },

  'align/menu': { steps: [{ panel: ['il15_design24_af2', 'A', 'align', 'to molecule (*/CA)', 'il15_design24'], cmd: 'cmd.align("polymer and name CA and (il15_design24_af2)","polymer and name CA and (il15_design24)",quiet=0,object="aln_il15_design24_af2_to_il15_design24",reset=1)' }], answers: [12.9, 186] },
  'align/chains': { steps: [{ type: 'align il15_design24_af2 and chain B, il15_design24 and chain B' }, { type: 'align il15_design24_af2 and chain A, il15_design24 and chain A' }], answers: [0.47, 10.6, 'The binder refolds as designed, but AlphaFold2 cannot fold IL-15 from one sequence'] },
  'align/compare': { steps: [{ type: 'super il15_design24_af2 and chain B, il15_design24 and chain B' }, { type: 'super il15_design13_af2 and chain B, il15_design13 and chain B' }], answers: [10.9, 'Design 24'] },

  'images/png': { steps: [{ type: 'bg_color white' }, { type: 'png binder_fig.png, width=1200, height=900, dpi=300, ray=1' }] },
  'images/transparent': { steps: [{ type: 'set ray_opaque_background, 0' }, { main: ['File', 'Export Image As', 'PNG...'], cmd: 'png figure.png, width=1200, height=900, dpi=300, ray=1', dialog: { check: 'ray' } }] },
  'images/scenes': { steps: [{ type: 'scene F1, store' }, { type: 'get_view' }, { type: 'turn y, 90' }, { type: 'scene F1' }] },

  'scripts/run': { steps: [{ type: '@interface_figure.pml' }], answers: ['slate'] },
  'scripts/log': { steps: [{ type: 'log_open mywork.pml' }, { type: 'hide everything' }, { type: 'show cartoon' }, { type: 'spectrum count, rainbow, name CA' }, { type: 'log_close' }] }
};
