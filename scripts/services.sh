#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD/.tools/services"
export MWS_DPSK_REPO="${MWS_DPSK_REPO:-$ROOT/deepseek-harness}"
export MWS_OPENWEBUI_REPO="${MWS_OPENWEBUI_REPO:-$ROOT/open-webui}"
export MWS_OPEN_TERMINAL_REPO="${MWS_OPEN_TERMINAL_REPO:-$ROOT/open-terminal}"
action="${1:-setup}"
case "$action" in paths|fetch|setup|knowledge|dpsk) ;; *) echo '用法：services.sh [paths|fetch|setup|knowledge|dpsk]' >&2; exit 2;; esac
fetch_service() (
  name="$1" target="$2" source="$3" revision="$4"
  if [ "$target" = "$ROOT/$name" ]; then
    printf '%s  %s  %s\n' "$name" "$target" "$revision"
  else
    printf '%s  %s  (自定义目录)\n' "$name" "$target"
  fi
  if [ "$action" = paths ]; then exit 0; fi
  if [ "$target" != "$ROOT/$name" ]; then
    [[ "$target" = /* && -d "$target" ]] || { echo "自定义源码目录必须为已存在的绝对路径：$target" >&2; exit 1; }
    exit 0
  fi
  if [ -e "$target" ]; then
    if [ ! -d "$target/.git" ] || [ "$(git -C "$target" rev-parse HEAD)" != "$revision" ]; then
      echo "目录已存在且版本不符，保留原文件。请先备份并移走 $target" >&2
      exit 1
    fi
    exit 0
  fi
  mkdir -p "$ROOT"
  stage="$(mktemp -d "$ROOT/.$name.XXXXXX")"
  trap 'if [ -d "$stage" ]; then echo "未完成的下载保留在 $stage" >&2; fi' EXIT
  git init -q "$stage"
  git -C "$stage" remote add origin "https://github.com/$source.git"
  git -C "$stage" fetch --depth=1 --no-tags origin "$revision"
  git -C "$stage" checkout --detach -q FETCH_HEAD
  test "$(git -C "$stage" rev-parse HEAD)" = "$revision"
  test ! -e "$target"
  mv "$stage" "$target"
)
if [ "$action" != knowledge ]; then
  fetch_service deepseek-harness "$MWS_DPSK_REPO" deepseek-ai/deepseek-harness 4b399c39a6d1479cd84ca591b4d7c88e24d38a96
fi
if [ "$action" != dpsk ]; then
  fetch_service open-webui "$MWS_OPENWEBUI_REPO" open-webui/open-webui b0e6098e940942281d9c83f3529ea117287a3a22
  fetch_service open-terminal "$MWS_OPEN_TERMINAL_REPO" open-webui/open-terminal 70504212349d956cf21fbaef66bacd5e285df451
fi
case "$action" in paths|fetch) exit 0;; esac
if [ "$action" = setup ] && [ -f "$MWS_DPSK_REPO/apps/web/dist/index.html" ] && [ -d "$MWS_DPSK_REPO/node_modules/tsx" ]; then
  echo "复用已构建的 Harness，重新构建请运行 npm run services:dpsk"
elif [ "$action" != knowledge ]; then
  bash scripts/start-dpsk.sh "$MWS_DPSK_REPO" --build
fi
if [ "$action" = setup ] && [ -f "$MWS_OPENWEBUI_REPO/build/index.html" ] && [ -x "$MWS_OPENWEBUI_REPO/.venv/bin/uvicorn" ] && [ -x "$MWS_OPEN_TERMINAL_REPO/.venv/bin/open-terminal" ]; then
  echo "复用已构建的 Open WebUI 和 Open Terminal，重新构建请运行 npm run services:knowledge"
elif [ "$action" != dpsk ]; then
  bash scripts/setup-openwebui.sh --downloaded
fi
