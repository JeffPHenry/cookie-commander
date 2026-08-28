#!/usr/bin/env bash
# Build a Safari Web Extension from the Chrome source.
#
# One codebase ships to both: js/platform.js feature-detects the APIs Safari
# lacks (history, notifications) and degrades instead of throwing. This script
# only stages the files and rewrites the manifest for Safari's stricter
# permission validation, then hands off to Apple's converter.
#
# Requires Xcode. If the converter reports
#   "A required plugin failed to load"
# run this once, with sudo, and try again:
#   sudo xcodebuild -runFirstLaunch
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="${1:-$SRC/build/safari}"
STAGE="$OUT/extension"
APP_NAME="Cookie Commander"
BUNDLE_ID="${BUNDLE_ID:-com.aerendir.cookiecommander}"

echo "==> staging extension files"
rm -rf "$STAGE"
mkdir -p "$STAGE/js"
cp "$SRC/manifest.json" "$SRC/sw.js" "$SRC/dashboard.html" "$SRC/dashboard.css" "$SRC/icon128.png" "$STAGE/"
cp "$SRC"/js/*.js "$STAGE/js/"

echo "==> rewriting manifest for Safari"
# Safari refuses to load an extension that declares a permission it does not
# implement, so "history" moves to optional_permissions: Chrome still grants it
# at install, Safari simply never offers it and historyByHost() returns empty.
python3 - "$STAGE/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]
m = json.load(open(p))
perms = m.get("permissions", [])
optional = set(m.get("optional_permissions", []))
for degradable in ("history", "notifications"):
    if degradable in perms:
        perms.remove(degradable)
        optional.add(degradable)
m["permissions"] = perms
m["optional_permissions"] = sorted(optional)
m["browser_specific_settings"] = {"safari": {"strict_min_version": "16.4"}}
json.dump(m, open(p, "w"), indent=2)
print("   permissions:", perms)
print("   optional:   ", sorted(optional))
PY

echo "==> running Apple's converter"
mkdir -p "$OUT/project"
xcrun safari-web-extension-converter "$STAGE" \
  --project-location "$OUT/project" \
  --app-name "$APP_NAME" \
  --bundle-identifier "$BUNDLE_ID" \
  --macos-only --no-open --no-prompt --force

cat <<EOF

==> done
Xcode project: $OUT/project/$APP_NAME/$APP_NAME.xcodeproj

To run it:
  1. open "$OUT/project/$APP_NAME/$APP_NAME.xcodeproj"
  2. Build & Run (the wrapper app launches, then quit it)
  3. Safari > Settings > Advanced > "Show features for web developers"
  4. Safari > Develop > "Allow Unsigned Extensions"   (resets each Safari launch)
  5. Safari > Settings > Extensions > enable Cookie Commander

Known Safari gaps, handled by js/platform.js rather than crashing:
  - history API absent  -> visit counts / "Most viewed" stay empty
  - notifications absent -> alerts still logged, shown in Rules > Recent alerts
EOF
