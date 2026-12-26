#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

: "${MWS_TEST_ARTIFACTS:?请使用 npm run test:e2e 或 npm test 构建并运行隔离测试}"
TEST_PORT=${MWS_TEST_PORT:-47822}
TEST_DATA="$(mktemp -d "${TMPDIR:-/tmp}/myworkstation-e2e.XXXXXX")"
cp tests/fixtures/{agents,monitor}.json "$TEST_DATA/"
SERVER_PID=''
cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TEST_DATA"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

test -f "$MWS_TEST_ARTIFACTS/dist/index.html"
"$MWS_TEST_ARTIFACTS/myworkstation-test" -addr "127.0.0.1:$TEST_PORT" -data "$TEST_DATA" \
  -dist "$MWS_TEST_ARTIFACTS/dist" -agents mock -isolated-test &
SERVER_PID=$!
wait "$SERVER_PID"
