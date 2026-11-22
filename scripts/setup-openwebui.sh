#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="${MWS_OPENWEBUI_REPO:-$(dirname "$PWD")/open-webui}"
if [ ! -f "$REPO/backend/open_webui/main.py" ]; then
  echo "找不到 Open WebUI 源码：$REPO。请设置 MWS_OPENWEBUI_REPO。" >&2
  exit 1
fi
if ! command -v uv >/dev/null; then
  echo '请先安装 uv：https://docs.astral.sh/uv/getting-started/installation/' >&2
  exit 1
fi
if [ ! -x "$REPO/.venv/bin/python" ]; then uv venv --python 3.12 "$REPO/.venv"; fi
uv pip install --python "$REPO/.venv/bin/python" -e "$REPO"
if [ ! -d "$REPO/node_modules" ]; then (cd "$REPO" && CYPRESS_INSTALL_BINARY=0 npm ci --no-audit --no-fund); fi
(cd "$REPO" && npm run build)
TERMINAL_REPO="${MWS_OPEN_TERMINAL_REPO:-$(dirname "$REPO")/open-terminal}"
if [ ! -d "$TERMINAL_REPO/.git" ]; then git clone --depth 1 https://github.com/open-webui/open-terminal.git "$TERMINAL_REPO"; fi
if [ ! -x "$TERMINAL_REPO/.venv/bin/python" ]; then uv venv --python 3.12 "$TERMINAL_REPO/.venv"; fi
uv pip install --python "$TERMINAL_REPO/.venv/bin/python" -e "$TERMINAL_REPO"
echo '原版 Open WebUI 与本机 Open Terminal 已就绪。重启工作站后自动启动，文档每 15 分钟静默同步。'
