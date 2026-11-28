#!/usr/bin/env bash
# Capture the three dashboard views at 1440x900 with headless Chrome, from the
# built page in out/ (run main.ts first). Each view is a URL hash state.
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PAGE="file://$PWD/out/dashboard/index.html"

shot() { # name hash
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size=1440,900 --virtual-time-budget=2000 --screenshot="screenshots/$1" "$PAGE$2" 2>/dev/null
  echo "screenshots/$1 $(wc -c < "screenshots/$1") bytes"
}

shot 1-board.png ''
shot 2-detail.png '#p=gauntlet'
shot 3-filtered.png '#list=early&trend=up&sort=implied&dir=desc'
