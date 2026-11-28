#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NODE="$ROOT/runtime/bin/node"
if [ ! -x "$NODE" ]; then
  echo "Runtime Node embarqué absent : extraire le payload Linux officiel complet (pas le checkout Git)." >&2
  exit 1
fi
exec "$NODE" "$ROOT/scripts/install-managed.mjs" --source "$ROOT" "$@"
