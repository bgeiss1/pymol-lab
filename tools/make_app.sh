#!/usr/bin/env bash
# Builds "PyMOL Lab Dashboard.app" on the Desktop. Double clicking it starts the local server
# if it is not already running and opens the text dashboard, the same way the other MIP 662 dashboards do.
#
#   bash tools/make_app.sh
#
# Safe to run again. That is also how you fix the app after moving the site folder.
set -euo pipefail

SITE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${1:-$HOME/Desktop/PyMOL Lab Dashboard.app}"

[ -f "$SITE/serve.mjs" ] || { echo "No serve.mjs in $SITE. Run this from inside the site folder."; exit 1; }

rm -rf "$DEST"
mkdir -p "$DEST/Contents/MacOS" "$DEST/Contents/Resources"

cat > "$DEST/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>PyMOL Lab Dashboard</string>
  <key>CFBundleDisplayName</key><string>PyMOL Lab Dashboard</string>
  <key>CFBundleIdentifier</key><string>edu.colostate.mip662.pymollabdashboard</string>
  <key>CFBundleVersion</key><string>1.0</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>PyMOL Lab Dashboard</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# macOS does not let a homemade app read folders on the Desktop (it fails with "Operation not
# permitted" and no prompt). So the launcher never reads the site itself: it opens the dashboard
# if the server is already up, and otherwise asks Terminal, which can read the Desktop, to start it.
cat > "$DEST/Contents/MacOS/PyMOL Lab Dashboard" <<LAUNCH
#!/bin/bash
if /usr/bin/curl -s -o /dev/null http://localhost:8007/admin.html; then exec /usr/bin/open http://localhost:8007/admin.html; fi
/usr/bin/open -a Terminal "$SITE/tools/open_dashboard.command" || osascript -e 'display alert "PyMOL Lab Dashboard" message "Could not start the server. Rebuild this app with bash tools/make_app.sh if the site folder moved."'
LAUNCH

chmod +x "$DEST/Contents/MacOS/PyMOL Lab Dashboard"
chmod +x "$SITE/tools/open_dashboard.sh" "$SITE/tools/open_dashboard.command"

# Borrow the GROMACS app's icon if there is one, so the two look like a pair.
for src in "$HOME/Desktop/GROMACS Dashboard.app/Contents/Resources"/*.icns; do
  [ -f "$src" ] || continue
  cp "$src" "$DEST/Contents/Resources/app.icns"
  /usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string app" "$DEST/Contents/Info.plist" >/dev/null 2>&1 || true
  break
done

codesign --force --deep -s - "$DEST" >/dev/null 2>&1 || true
touch "$DEST"
echo "Built: $DEST"
echo "It serves $SITE on port 8007 and opens the dashboard."
echo
echo "Double click it. The first time, macOS may ask whether you are sure, because it is"
echo "an app you built rather than one you downloaded. Open it once and it stops asking."
