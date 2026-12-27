#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

E2E_ONLY=false
if [ "${1:-}" = "--e2e-only" ]; then
  E2E_ONLY=true
  shift
fi
GO="$(command -v go || true)"
if [ -z "$GO" ] && [ -x .tools/go/bin/go ]; then GO="$PWD/.tools/go/bin/go"; fi
if [ -z "$GO" ]; then echo '请安装 Go 1.25+ 后重试。' >&2; exit 1; fi

MWS_TEST_ARTIFACTS="$(mktemp -d "${TMPDIR:-/tmp}/myworkstation-test.XXXXXX")"
export MWS_TEST_ARTIFACTS
trap 'rm -rf "$MWS_TEST_ARTIFACTS"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

npm run build -- --outDir "$MWS_TEST_ARTIFACTS/dist"
if [ "$E2E_ONLY" = false ]; then
  "$GO" test -race ./server ./internal/pushbridge ./cmd/mws-push
  "$GO" vet ./server ./internal/pushbridge ./cmd/mws-push
fi
"$GO" build -o "$MWS_TEST_ARTIFACTS/myworkstation-test" ./server
npx --no-install playwright test "$@"
