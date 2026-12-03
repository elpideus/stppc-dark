#!/usr/bin/env bash
# Build the inventory harness natively against every puzzle and write
# one JSON file per game to docs/rust-port/inventory/.
#
# Usage: tools/inventory/run.sh [--samples N] [game ...]
#
# Needs a C compiler and the patched upstream tree (scripts/fetch-upstream.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="$ROOT/.cache/upstream"
OUT="$ROOT/docs/rust-port/inventory"
OBJ="$ROOT/.cache/native"
CC="${CC:-cc}"
CFLAGS="-O2 -g0 -w -I$SRC"

samples=()
games=()
while [ $# -gt 0 ]; do
  case "$1" in
    --samples) samples=(--samples "$2"); shift 2 ;;
    *) games+=("$1"); shift ;;
  esac
done

[ -f "$SRC/puzzles.h" ] || "$ROOT/scripts/fetch-upstream.sh"
if [ ${#games[@]} -eq 0 ]; then
  mapfile -t games < <("$ROOT/scripts/list-games.sh")
fi

mkdir -p "$OBJ" "$OUT"

core=(combi divvy draw-poly drawing dsf findloop grid latin laydomino loopgen
      malloc matching midend misc penrose penrose-legacy ps random sort tdq
      tree234 version hat spectre)
if [ ! -f "$OBJ/libcommon.a" ] || [ "$SRC/misc.c" -nt "$OBJ/libcommon.a" ]; then
  echo "building native core library" >&2
  objs=()
  for f in "${core[@]}"; do
    $CC $CFLAGS -c "$SRC/$f.c" -o "$OBJ/$f.o"
    objs+=("$OBJ/$f.o")
  done
  rm -f "$OBJ/libcommon.a"
  ar rcs "$OBJ/libcommon.a" "${objs[@]}"
  # nullfe's empty frontend_default_colour is renamed out of the way;
  # the harness supplies the 0.9 grey the web front end uses.
  $CC $CFLAGS -Dfrontend_default_colour=nullfe_unused_default_colour \
    -c "$SRC/nullfe.c" -o "$OBJ/nullfe.o"
fi
$CC $CFLAGS -c "$ROOT/tools/inventory/inventory.c" -o "$OBJ/inventory.o"

for g in "${games[@]}"; do
  $CC $CFLAGS -c "$SRC/$g.c" -o "$OBJ/$g.o"
  $CC -o "$OBJ/inventory-$g" "$OBJ/inventory.o" "$OBJ/$g.o" "$OBJ/nullfe.o" \
    "$OBJ/libcommon.a" -lm
  start=$(date +%s)
  if ! "$OBJ/inventory-$g" "${samples[@]}" > "$OUT/$g.json.tmp"; then
    echo "inventory failed for $g" >&2; exit 1
  fi
  python3 -m json.tool --indent 1 "$OUT/$g.json.tmp" > "$OUT/$g.json"
  rm "$OUT/$g.json.tmp"
  echo "$g: $(( $(date +%s) - start ))s" >&2
done
python3 "$ROOT/tools/inventory/colour_names.py" "$SRC" "$OUT"
python3 "$ROOT/tools/inventory/report.py" "$SRC" "$OBJ" "$ROOT/docs/rust-port"
