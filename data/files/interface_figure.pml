# interface_figure.pml
# Builds the IL-15 and binder figure from lesson 8. Run it with @interface_figure.pml
# or File > Run Script... Each line is a PyMOL command, exactly as you would type it.
load il15_design24.pdb
hide everything
show cartoon, chain B
show surface, chain A
color grey80, chain A
color tv_orange, chain B
set transparency, 0.3
select interface, byres (chain A within 4 of chain B)
color slate, interface
bg_color white
orient chain B
