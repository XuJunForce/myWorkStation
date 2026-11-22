#!/bin/bash
# 读取本机 CPU 使用率 / 内存使用率 / 内置磁盘占用，输出单个百分比数值（0-100）。
# 用法: host-metrics.sh [cpu|mem|disk]
set -euo pipefail

mode="${1:-cpu}"
macmon="${MACMON:-/opt/homebrew/bin/macmon}"

usage() {
  echo "用法: $(basename "$0") [cpu|mem|disk]" >&2
  exit 2
}

case "$mode" in
  cpu|mem)
    if [ ! -x "$macmon" ]; then
      echo "未找到 macmon，请先 brew install macmon" >&2
      exit 1
    fi
    # macmon 逐样本输出 JSON；取最后一行有效样本。
    "$macmon" pipe -s 1 -i 500 | tail -n 1 | /usr/bin/python3 -c '
import json, sys
mode = sys.argv[1]
raw = sys.stdin.read().strip()
if not raw:
    sys.exit("macmon 未输出样本")
data = json.loads(raw)
if mode == "cpu":
    value = float(data["cpu_usage_pct"]) * 100
else:
    mem = data["memory"]
    total = float(mem["ram_total"])
    if total <= 0:
        sys.exit("内存总量无效")
    value = float(mem["ram_usage"]) / total * 100
print(f"{min(max(value, 0.0), 100.0):.1f}")
' "$mode"
    ;;
  disk)
    # APFS 容器中被 /System/Volumes/Data 使用的比例，即实际可用容量的占用。
    df -k /System/Volumes/Data | awk 'NR==2 { if ($2 > 0) printf "%.1f\n", $3 / $2 * 100; else exit 1 }'
    ;;
  *)
    usage
    ;;
esac
