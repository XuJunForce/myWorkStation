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
if [[ "$(uname -s)" == Darwin && ( ! -x work/bots-close-tab || scripts/bots-close-tab.swift -nt work/bots-close-tab ) ]]; then
  if /usr/bin/swiftc scripts/bots-close-tab.swift -o "work/bots-close-tab.$$"; then
    mv "work/bots-close-tab.$$" work/bots-close-tab
  else
    echo '未能构建 Bots 的 ⌘W 支持，仍可点击标签上的关闭按钮。' >&2
  fi
fi
"$GO" build -o work/myworkstation ./server
exec work/myworkstation "$@"
