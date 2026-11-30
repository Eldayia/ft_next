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
if [ -x /usr/bin/uname ] && [ "$(/usr/bin/uname -s)" = Darwin ]; then
  # Finder/Dock launches only get /usr/bin:/bin:/usr/sbin:/sbin; Podman is
  # usually installed by Homebrew or by the official installer.
  for dir in /opt/podman/bin /usr/local/bin /opt/homebrew/bin; do
    case ":$PATH:" in *":$dir:"*) ;; *) [ -d "$dir" ] && PATH="$dir:$PATH" ;; esac
  done
  export PATH
  # Files extracted by Finder from a downloaded archive inherit the Gatekeeper
  # quarantine; bundled helper binaries would then be refused. Never lift it
  # silently: explain what the user may decide to do.
  if [ -x /usr/bin/xattr ] && /usr/bin/xattr -p com.apple.quarantine "$ROOT/bootstrap.mjs" >/dev/null 2>&1; then
    echo "Ft_Next est en quarantaine macOS (archive téléchargée puis extraite par le Finder)." >&2
    echo "Préférer l'installateur hors ligne (sh Ft_Next-*-darwin-arm64-install.run), ou, si tu fais confiance à cette archive :" >&2
    echo "  xattr -dr com.apple.quarantine '$ROOT'" >&2
    exit 1
  fi
fi
if [ ! -f "$ROOT/bootstrap.mjs" ]; then
  echo "Bootstrap Ft_Next absent : $ROOT/bootstrap.mjs. Extraire toute l'archive." >&2
  exit 1
fi
exec "$NODE" "$ROOT/bootstrap.mjs"
