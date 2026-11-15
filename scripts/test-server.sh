#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
TEST_DATA=$(mktemp -d "${TMPDIR:-/tmp}/myworkstation-e2e.XXXXXX")
trap 'rm -rf "$TEST_DATA"' EXIT
GO="$(command -v go || true)"
if [ -z "$GO" ] && [ -x .tools/go/bin/go ]; then GO="$PWD/.tools/go/bin/go"; fi
if [ -z "$GO" ]; then echo '请安装 Go 1.24+ 后重试。'; exit 1; fi
mkdir -p work
"$GO" build -o work/myworkstation-test ./server
work/myworkstation-test -addr 127.0.0.1:47822 -data "$TEST_DATA" &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; rm -rf "$TEST_DATA"' EXIT
wait "$SERVER_PID"
