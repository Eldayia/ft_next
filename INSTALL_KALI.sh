#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -eq 0 ]]; then
  echo "Lance cet installateur avec ton utilisateur normal, pas directement en root."
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Keep the legacy technical install path for safe in-place upgrades. User-facing
# application identity is Ft_Next; moving this path is a separate migration.
TARGET="$HOME/.local/share/next-friends"
APPDIR="$HOME/.local/share/applications"
ICONDIR="$HOME/.local/share/icons/hicolor/scalable/apps"

if ! command -v apt-get >/dev/null 2>&1; then
  echo "Cet installateur est prévu pour Kali Linux / Debian."
  exit 1
fi

echo "Mise à jour des dépôts…"
sudo apt-get update

echo "Installation des dépendances système…"
sudo apt-get install -y \
  nodejs npm podman \
  python3 python3-gi \
  gir1.2-gtk-3.0 gir1.2-webkit2-4.1 \
  desktop-file-utils libgtk-3-bin \
  uidmap slirp4netns fuse-overlayfs

echo "Vérification GTK / WebKit…"
python3 - <<'PY'
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2
print("GTK/WebKit prêts.")
PY

echo "Installation de Ft_Next dans $TARGET…"
mkdir -p "$TARGET" "$APPDIR" "$ICONDIR"
if [[ ! -f "$TARGET/.local/db.json" && -f "$ROOT/.local/db.json" ]]; then
  mkdir -p "$TARGET/.local"
  chmod 700 "$TARGET/.local"
  install -m 600 "$ROOT/.local/db.json" "$TARGET/.local/db.json"
fi

find "$TARGET" -mindepth 1 -maxdepth 1 ! -name '.local' -exec rm -rf -- {} +

tar -C "$ROOT" \
  --exclude='./node_modules' \
  --exclude='./dist' \
  --exclude='./.local' \
  --exclude='./Next_Ami.zip' \
  -cf - . | tar -C "$TARGET" -xf -

cd "$TARGET"
npm ci
npm run build

chmod +x scripts/launch-next.sh scripts/stop-next.sh scripts/next-app.py

echo "Préparation de PostgreSQL et du runner C…"
if podman container exists next-friends-db 2>/dev/null; then
  EXISTING_OWNER="$(podman inspect --format '{{index .Config.Labels "app.next.friends"}}' next-friends-db)"
  if [[ "$EXISTING_OWNER" == "$ROOT" && "$ROOT" != "$TARGET" ]]; then
    FT_NEXT_MIGRATE_OWNER_FROM="$ROOT" npx tsx scripts/services.ts
  else
    npx tsx scripts/services.ts
  fi
else
  npx tsx scripts/services.ts
fi
podman stop next-friends-db >/dev/null 2>&1 || true

cp public/ft_next.svg "$ICONDIR/com.ft_next.training.svg"

cat > "$APPDIR/com.ft_next.training.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Ft_Next
GenericName=Entraînement C
Comment=Entraînement C adaptatif local
Exec=$TARGET/scripts/launch-next.sh
Icon=com.ft_next.training
Terminal=false
Categories=Development;Education;
Keywords=C;training;exercise;coding;exam;
StartupNotify=true
StartupWMClass=com.ft_next.training
DBusActivatable=false
EOF

chmod 644 "$APPDIR/com.ft_next.training.desktop"

update-desktop-database "$APPDIR" 2>/dev/null || true
gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" 2>/dev/null || true

echo
echo "Installation terminée."
echo "Ouvre le menu des applications de Kali et cherche : Ft_Next"
echo "Au premier lancement, entre simplement ton blaze."
