#!/usr/bin/env bash
# Compile every puzzle to WebAssembly with our engine glue.
#
#   scripts/build-wasm.sh            all games
#   scripts/build-wasm.sh net mines  just these
#
# Output: .cache/wasm/<game>.js and .cache/wasm/<game>.wasm
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=../upstream.env
source "$ROOT/upstream.env"
SRC="$ROOT/.cache/upstream"
BUILD="$ROOT/.cache/build-wasm"
OUT="$ROOT/.cache/wasm"

"$ROOT/scripts/setup-emsdk.sh"
# shellcheck disable=SC1091
source "$ROOT/.cache/emsdk/emsdk_env.sh" >/dev/null 2>&1
"$ROOT/scripts/fetch-upstream.sh"

# Our glue replaces upstream's: emccpre.js is the --pre-js and
# emcclib.js the --js-library that upstream's cmake already links.
cp "$ROOT/frontend/pre.js" "$SRC/emccpre.js"
cp "$ROOT/frontend/lib.js" "$SRC/emcclib.js"

games=("$@")
if [ ${#games[@]} -eq 0 ]; then
  mapfile -t games < <("$ROOT/scripts/list-games.sh")
fi

emcmake cmake -S "$SRC" -B "$BUILD" -DCMAKE_BUILD_TYPE=Release \
  -DMIN_FIREFOX_VERSION=79 -DMIN_CHROME_VERSION=85 \
  -DMIN_SAFARI_VERSION=150000 >/dev/null
cmake --build "$BUILD" -j"$(nproc)" --target "${games[@]}" 2>&1 \
  | grep -vE '^\[|^$' || true

mkdir -p "$OUT"
for g in "${games[@]}"; do
  cp "$BUILD/$g.js" "$BUILD/$g.wasm" "$OUT/"
done
echo "built ${#games[@]} games into $OUT" >&2
