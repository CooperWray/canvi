#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
CONFIG_DIR="${CANVI_CONFIG_DIR:-$HOME/.config/canvi}"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST="$PLIST_DIR/com.canvi.sync.plist"
PYTHON="${CANVI_PYTHON:-/usr/bin/python3}"
LOG="$CONFIG_DIR/sync.log"

mkdir -p "$CONFIG_DIR" "$PLIST_DIR"
chmod 700 "$CONFIG_DIR"

if [[ ! -f "$CONFIG_DIR/config.json" ]]; then
  cat > "$CONFIG_DIR/config.json" <<'EOF'
{
  "workerUrl": "https://canvi-bridge.example.workers.dev",
  "token": "replace-with-the-same-token-as-the-worker-secret",
  "schoolDir": "~/School"
}
EOF
  chmod 600 "$CONFIG_DIR/config.json"
  echo "Wrote placeholder config to $CONFIG_DIR/config.json — edit it before the first run."
fi

sed \
  -e "s|__PYTHON__|$PYTHON|g" \
  -e "s|__SCRIPT__|$ROOT/canvi_sync.py|g" \
  -e "s|__SYNC_DIR__|$ROOT|g" \
  -e "s|__LOG__|$LOG|g" \
  -e "s|__CONFIG_DIR__|$CONFIG_DIR|g" \
  "$ROOT/com.canvi.sync.plist.template" > "$PLIST"

launchctl unload "$PLIST" >/dev/null 2>&1 || true
launchctl load "$PLIST"
echo "Installed launchd job com.canvi.sync (daily at 07:00)."
echo "Run once now with: $PYTHON $ROOT/canvi_sync.py"
