#!/usr/bin/env bash
# Print the finished puzzles upstream builds, one per line, sorted.
# (Reads puzzle(...) calls from upstream's CMakeLists.txt; nullgame, the
# empty template game, is left out.)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
grep -oE '^puzzle\([a-z]+' "$ROOT/.cache/upstream/CMakeLists.txt" \
  | sed 's/^puzzle(//' | grep -vx nullgame | sort
