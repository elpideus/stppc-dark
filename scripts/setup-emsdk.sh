#!/usr/bin/env bash
# Install the pinned Emscripten SDK into .cache/emsdk (no root needed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=../upstream.env
source "$ROOT/upstream.env"
EMSDK="$ROOT/.cache/emsdk"

if [ ! -d "$EMSDK/.git" ]; then
  mkdir -p "$ROOT/.cache"
  git clone --quiet --depth 1 https://github.com/emscripten-core/emsdk.git "$EMSDK"
fi
if [ "$(cat "$EMSDK/.stppc-version" 2>/dev/null)" != "$EMSDK_VERSION" ]; then
  (cd "$EMSDK" && ./emsdk install "$EMSDK_VERSION" >/dev/null \
     && ./emsdk activate "$EMSDK_VERSION" >/dev/null)
  echo "$EMSDK_VERSION" > "$EMSDK/.stppc-version"
fi
