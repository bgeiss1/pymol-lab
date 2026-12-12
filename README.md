# PyMOL Lab

Practice with PyMOL for MIP 662, through both the menus and the `PyMOL>` command line. Each
exercise opens a practice copy of the PyMOL window in the page (menu bar, output log, command
line, the object panel with its A S H L C menus, the sequence viewer, the mouse panel and the
Measurement wizard), and a list beside the task ticks off each step as the student does it.
Eleven lessons, 33 exercises, on the dengue 2 NS5 methyltransferase (3EVG) and two bat IL-15
binder designs with their AlphaFold2 models. Ungraded practice: progress lives in each
student's browser.

The practice PyMOL is a simulation written for this site (JavaScript plus 3Dmol.js for the 3D
picture). It is not PyMOL and contains no PyMOL code. Every menu item runs the same command
string real PyMOL runs, and the output lines, selection counts, distances, angles, polar
contacts and align/super results were recorded from real open-source PyMOL (3.2.0a, the
`pymol-open-source` build) and are checked by the tests. Commands the practice copy does not
have print a note that says so.

## Run it locally

```bash
cd ~/Desktop/Code/MIP662_practice_tool/pymol-lab
node serve.mjs                 # http://localhost:8007/  and  http://localhost:8007/admin.html
```

No Node on the Mac? Use the copy inside VS Code:

```bash
ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code" serve.mjs
```

`bash tools/make_app.sh` builds **PyMOL Lab Dashboard.app** on the Desktop. Double clicking it
starts the server (port 8007) and opens the dashboard.

## Edit lessons

`admin.html` (local only, never published) edits `data/lessons.json`: the home page text, each
lesson's reading, and each exercise's task, hints, "Show the steps" text and questions.
**Save** writes the file and keeps a backup in `data/backups/`. **Publish** commits
`data/lessons.json` and pushes.

Two parts of an exercise are JSON, with a reference table in the dashboard:

- **setup**: what the practice PyMOL has before the student starts, for example
  `{"load": ["3evg.pdb"], "run": ["hide everything", "show cartoon"]}`. `load` entries can say
  `"il15_design24_af2.pdb as af2"`. `run` lines are PyMOL commands run quietly.
- **checks**: what must be true for the exercise to count as done, each with a `say` line the
  student sees, for example `{"type": "rep", "rep": "sticks", "selection": "3evg and resi 61", "say": "Sticks on Lys 61"}`.
  Selections in checks compare the atoms picked, so `resi 61+146` matches `resi 61 or resi 146`.

## Tests

```bash
npm test
# or: ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code" tests/run.mjs
```

They check the lessons file and the style rules (no dashes or semicolons, no banned words,
American spelling), compare selection counts, measurements, polar contacts and all 84
align/super cases with real PyMOL, run every leaf of every object panel menu, and walk each
exercise from its start (checks fail) through the solution steps (checks pass, answers right).

`tests/walk.mjs` does the same walk in a real browser with Playwright, clicking the menus and
atoms. It needs Playwright and the server running:
`node tests/walk.mjs http://localhost:8007 [lesson/exercise]`.

## Data

`data/files/3evg.pdb` is the 3EVG target from the BindCraft2 visualizer. The IL-15 files are
RFD4-Proteina designs 24 and 13 from the Face A binder run on the RFD4 visualizer, each with its
AF2 refold (pLDDT in the B column), renumbered to match the IL-15 model (residues 17 to 133).
`tools/make_data.py` builds the files and `data/pymol/` (menus, colors, settings and command
names read out of real PyMOL), and `tools/make_reference.py`
records the align/super results and the reference numbers the tests use. Both need
open-source PyMOL:

```bash
python tools/make_data.py /path/to/raw/files
python tools/make_reference.py
```

## Publish

See `PUBLISH.md`. The Pages build (`tools/build_pages.sh`) leaves out the dashboard, the server,
the tests and the scripts.
