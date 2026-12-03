#!/usr/bin/env bash
# Fetch Simon Tatham's puzzles at the commit pinned in upstream.env into
# .cache/upstream and apply our patches. Safe to re-run: the tree is
# reset to the pinned commit first.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=../upstream.env
source "$ROOT/upstream.env"
DEST="$ROOT/.cache/upstream"

if [ ! -d "$DEST/.git" ]; then
  mkdir -p "$ROOT/.cache"
  git clone --quiet "$UPSTREAM_URL" "$DEST"
fi
cd "$DEST"
if ! git cat-file -e "$UPSTREAM_COMMIT^{commit}" 2>/dev/null; then
  git fetch --quiet origin
fi
git checkout --quiet --force "$UPSTREAM_COMMIT"
git clean --quiet -fdx
for p in "$ROOT"/patches/*.patch; do
  git apply --whitespace=nowarn "$p"
done
echo "upstream $(git rev-parse --short HEAD) ready in $DEST, patches applied" >&2
