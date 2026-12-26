#!/usr/bin/env bash
# Installs prerequisites once. Service processes are only started by the Go entry point.
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in git node npm pnpm uv; do
  command -v "$tool" >/dev/null || { echo "请先安装 $tool，详见 README.md" >&2; exit 1; }
done
if ! command -v go >/dev/null && [ ! -x .tools/go/bin/go ]; then
  echo '请先安装 Go 1.24+' >&2
  exit 1
fi
mysql_server="${MWS_MYSQLD:-}"
if [ -z "$mysql_server" ]; then
  for bin in .tools/mysql/mysqld /opt/homebrew/opt/mysql@8.4/bin/mysqld /usr/local/opt/mysql@8.4/bin/mysqld mysqld /usr/sbin/mysqld; do
    if command -v "$bin" >/dev/null; then mysql_server="$bin"; break; fi
  done
fi
if [ -z "$mysql_server" ] && command -v brew >/dev/null; then
  HOMEBREW_NO_INSTALL_CLEANUP=1 brew install --skip-post-install mysql@8.4
  mysql_server="$(brew --prefix mysql@8.4)/bin/mysqld"
fi
if [ -z "$mysql_server" ] || ! "$mysql_server" --no-defaults --version; then
  echo '请检查 MySQL 8.4 的安装，或使用 MWS_MYSQLD 指定可执行文件。' >&2
  exit 1
fi
exec bash scripts/services.sh setup
