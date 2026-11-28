#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NODE="$ROOT/runtime/bin/node"
if [ ! -x "$NODE" ]; then
  echo "Runtime Node embarqué absent ou non exécutable : $NODE" >&2
  exit 1
fi
exec "$NODE" --import "$ROOT/node_modules/tsx/dist/loader.mjs" "$ROOT/scripts/launch-portable.ts"
