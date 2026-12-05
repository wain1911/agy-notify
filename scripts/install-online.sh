#!/usr/bin/env bash
set -euo pipefail

REPO="${AGY_NOTIFY_REPO:-wain1911/agy-notify}"
TAG="${AGY_NOTIFY_TAG:-latest}"
ASSET_URL="${AGY_NOTIFY_ASSET_URL:-}"
PLUGIN_DIR="${AGY_NOTIFY_PLUGIN_DIR:-$HOME/.gemini/config/plugins/agy-notify}"
DATA_DIR="${AGY_NOTIFY_DATA_DIR:-$HOME/.gemini/antigravity/agy-notify}"

echo "================================================"
echo "  agy-notify (Notify Me) One-Click Setup"
echo "================================================"

get_node_major() {
  if ! command -v node >/dev/null 2>&1; then
    echo 0
    return
  fi
  node -v | sed -E 's/^v([0-9]+).*/\1/' || echo 0
}

NODE_MAJOR="$(get_node_major)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[!] Node.js >= 22 is required (current: v$NODE_MAJOR)."
  if [ "$(uname -s)" = "Darwin" ] && command -v brew >/dev/null 2>&1; then
    printf "Install Node.js 22 via Homebrew now? [y/N] "
    read -r ANS || ANS="n"
    if [ "$ANS" = "y" ] || [ "$ANS" = "Y" ]; then
      brew install node@22
      brew link --overwrite --force node@22 || true
      NODE_MAJOR="$(get_node_major)"
    fi
  fi
  if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "[!] Please install Node.js >= 22 from https://nodejs.org/ and re-run."
    exit 1
  fi
fi

NODE_BIN="$(command -v node)"
echo "[OK] Node.js: $($NODE_BIN -v) ($NODE_BIN)"

if [ -z "$ASSET_URL" ]; then
  if [ "$TAG" = "latest" ]; then
    ASSET_URL="https://github.com/$REPO/releases/latest/download/agy-notify.tar.gz"
  else
    ASSET_URL="https://github.com/$REPO/releases/download/$TAG/agy-notify.tar.gz"
  fi
fi

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

ARCHIVE="$TMP_DIR/agy-notify.tar.gz"
STAGE="$TMP_DIR/stage"
mkdir -p "$STAGE" "$DATA_DIR" "$PLUGIN_DIR"

echo "[*] Downloading $ASSET_URL"
curl -fsSL "$ASSET_URL" -o "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$STAGE"

if [ ! -f "$STAGE/plugin.json" ]; then
  echo "[ERROR] Invalid release archive: plugin.json missing"
  exit 1
fi

PID_FILE="$DATA_DIR/daemon.pid"
if [ -f "$PID_FILE" ]; then
  OLD_PID="$(tr -d '[:space:]' < "$PID_FILE" || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" 2>/dev/null || true
    sleep 0.5
  fi
fi

cp -R "$STAGE/." "$PLUGIN_DIR/"

if [ ! -f "$DATA_DIR/config.json" ]; then
  (cd "$PLUGIN_DIR" && "$NODE_BIN" --input-type=module -e "import { loadConfig, saveConfig } from './shared/config.mjs'; saveConfig(loadConfig());") >/dev/null 2>&1 || true
fi

DAEMON_PATH="$PLUGIN_DIR/daemon/cdp-bridge.mjs"
OS_NAME="$(uname -s)"
if [ "$OS_NAME" = "Darwin" ]; then
  UID_NUM="$(id -u)"
  LABEL="com.antigravity.agynotify"
  PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${DAEMON_PATH}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
EOF
  launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST" 2>/dev/null || true
  launchctl kickstart -k "gui/$UID_NUM/$LABEL" 2>/dev/null || true
else
  UNIT_DIR="$HOME/.config/systemd/user"
  mkdir -p "$UNIT_DIR"
  cat > "$UNIT_DIR/agy-notify-bridge.service" <<EOF
[Unit]
Description=Antigravity Notify Me CDP Bridge
After=default.target

[Service]
ExecStart="${NODE_BIN}" "${DAEMON_PATH}"
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  systemctl --user enable --now agy-notify-bridge.service >/dev/null 2>&1 || true
fi

echo "[SUCCESS] Installed agy-notify -> $PLUGIN_DIR"
echo "Open \"Notify Me\" in Antigravity to customize notifications."
