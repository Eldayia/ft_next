#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd -- "$ROOT"
NODE="$ROOT/runtime/bin/node"
# updatePaths()/prepareUpdateHandoff() own this marker and private runtime.
if [ -f "$ROOT/.local/updates/recovery.json" ]; then
  NODE="$ROOT/.local/updater-runtime/node"
fi
if [ ! -x "$NODE" ]; then
  echo "Runtime Node embarqué absent ou non exécutable : $NODE" >&2
  exit 1
fi
if [ ! -f "$ROOT/bootstrap.mjs" ]; then
  echo "Bootstrap Ft_Next absent : $ROOT/bootstrap.mjs. Extraire toute l'archive." >&2
  exit 1
fi
exec "$NODE" "$ROOT/bootstrap.mjs"
