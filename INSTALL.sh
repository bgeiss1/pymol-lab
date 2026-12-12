#!/usr/bin/env bash
# Installs PyMOL Lab on the Mac from the tgz saved out of the project thread.
#   bash INSTALL.sh ~/Downloads/pymol-lab-20261212.tgz
set -euo pipefail
TGZ="${1:?give the path to pymol-lab-20261212.tgz}"
DEST=~/Desktop/Code/MIP662_practice_tool
mkdir -p "$DEST"
if [ -d "$DEST/pymol-lab" ]; then mv "$DEST/pymol-lab" "$DEST/pymol-lab_backup_$(date +%Y%m%d%H%M%S)"; fi
tar -xzf "$TGZ" -C "$DEST"
cd "$DEST/pymol-lab"
NODE=node
command -v node >/dev/null || NODE='ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code"'
eval "$NODE tests/run.mjs" | tail -3
bash tools/make_app.sh
echo "Start it with:  cd $DEST/pymol-lab && $NODE serve.mjs   then open http://localhost:8007/"
