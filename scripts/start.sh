#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
GO="$(command -v go || true)"
if [ -z "$GO" ] && [ -x .tools/go/bin/go ]; then GO="$PWD/.tools/go/bin/go"; fi
if [ -z "$GO" ]; then echo '请安装 Go 1.25+ 后重试。'; exit 1; fi
if [ ! -d node_modules ]; then npm ci; fi
npm run build:bots
npm run build
mkdir -p work
"$GO" build -o work/myworkstation ./server
exec work/myworkstation "$@"
