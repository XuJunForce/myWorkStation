#!/usr/bin/env bash
set -euo pipefail
MWS_SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$1"
# Prefer a Node version supported by the source checkout, even from GUI launches.
node_supported() {
  "$1" -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>24 || major===24 && minor>=9 ? 0 : 1)' 2>/dev/null
}
if ! node_supported node; then
  for candidate in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin; do
    if node_supported "$candidate/node"; then
      export PATH="$candidate:$PATH"
      break
    fi
  done
fi
node_supported node || { echo "DeepSeek Harness requires Node 24.9+" >&2; exit 1; }
if [ "${2:-}" = "--build" ]; then
  pnpm install --frozen-lockfile
  exec pnpm run build
fi
# Use the supported dsh profile launcher; this is the original app and runtime.
# Register the local bridge in the Web profile, outside the upstream checkout.
mkdir -p "${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/@myworkstation"
ln -sfn "$MWS_SCRIPT_ROOT/dpsk-theme" "${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/@myworkstation/dpsk-theme"
exec node --import tsx/esm apps/cli/src/bin.ts web --patch "$MWS_SCRIPT_ROOT/dpsk-theme.overlay.yml" --host 127.0.0.1 --port 3080 --no-open
