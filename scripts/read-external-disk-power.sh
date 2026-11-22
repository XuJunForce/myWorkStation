#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SENSOR_DIR="$PROJECT_ROOT/scripts/monitor-sensors"
SENSOR_BIN="$PROJECT_ROOT/work/monitor-port-power"
if [[ ! -x "$SENSOR_BIN" || "$SENSOR_DIR/main.swift" -nt "$SENSOR_BIN" || "$SENSOR_DIR/SMCPowerReader.swift" -nt "$SENSOR_BIN" ]]; then
  mkdir -p "$PROJECT_ROOT/work"
  BUILD_TMP=$(mktemp -d "$PROJECT_ROOT/work/.monitor-port-power.XXXXXX")
  trap 'rm -rf "$BUILD_TMP"' EXIT
  /usr/bin/swiftc -O "$SENSOR_DIR/SMCPowerReader.swift" "$SENSOR_DIR/main.swift" -o "$BUILD_TMP/monitor-port-power"
  mv "$BUILD_TMP/monitor-port-power" "$SENSOR_BIN"
  rm -rf "$BUILD_TMP"
  trap - EXIT
fi
exec "$SENSOR_BIN" "$@"
