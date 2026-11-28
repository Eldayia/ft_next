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

if ! command -v pacman >/dev/null 2>&1; then
  echo "Cet installateur est prévu pour Arch Linux et ses dérivées utilisant pacman."
  exit 1
fi

echo "Mise à niveau du système et installation des dépendances…"
sudo pacman -Syu --needed \
  nodejs npm podman \
  python python-gobject gtk3 webkit2gtk-4.1 \
  desktop-file-utils fuse-overlayfs

echo "Vérification de Podman rootless…"
USERNAME="$(id -un)"
if ! grep -q "^${USERNAME}:" /etc/subuid 2>/dev/null || \
   ! grep -q "^${USERNAME}:" /etc/subgid 2>/dev/null; then
  cat <<EOF
Podman rootless a besoin d'une plage subuid et subgid pour ${USERNAME}.

Choisis une plage libre, puis exécute par exemple :
  sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 ${USERNAME}

Reconnecte ensuite ta session et relance INSTALL_ARCH.sh.
EOF
  exit 1
fi

if [[ "$(sysctl -n kernel.unprivileged_userns_clone 2>/dev/null || printf '1')" == "0" ]]; then
  cat <<'EOF'
Les espaces de noms utilisateur non privilégiés sont désactivés.
Ils sont nécessaires à Podman rootless. Active
kernel.unprivileged_userns_clone=1, puis relance l'installation.
EOF
  exit 1
fi

if ! podman info >/dev/null; then
  cat <<'EOF'
Podman rootless ne fonctionne pas pour cet utilisateur.
Si les plages subuid/subgid viennent d'être modifiées, reconnecte ta session puis
exécute `podman system migrate` avant de relancer l'installation.
EOF
  exit 1
fi

echo "Vérification GTK / WebKit…"
python3 - <<'PY'
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2
print("GTK/WebKit prêts.")
PY

echo "Installation de Ft_Next dans $TARGET…"
mkdir -p "$TARGET" "$TARGET/.local" "$APPDIR" "$ICONDIR"
chmod 700 "$TARGET/.local"

# Preserve an existing installed secret. For a source-prepared instance, copy
# the secret only into an empty target and pass an explicit old-root proof;
# services.ts verifies the secret and named volume before recreating a container.
if [[ ! -f "$TARGET/.local/db.json" && -f "$ROOT/.local/db.json" ]]; then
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
echo "Ouvre le menu des applications et cherche : Ft_Next"
echo "Au premier lancement, entre simplement ton blaze."
