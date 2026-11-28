# Installation

## Chemins et identifiants

- **Racine du projet** : chemin utilisé pour l'installation locale et les identifiants Podman
- **Application installée** : `$HOME/.local/share/next-friends`
- **Fichier .desktop** : `com.ft_next.training.desktop`
- **Icône** : `com.ft_next.training.svg`

## Installateurs

Ft_Next est fourni avec deux installateurs :

- `INSTALL_ARCH.sh` pour Arch Linux et dérivées (pacman)
- `INSTALL_KALI.sh` pour Kali Linux / Debian (apt)

Chaque installateur :
1. Vérifie les prérequis système
2. Installe les dépendances (Node.js, npm, Podman, Python, GTK/WebKit)
3. Prépare Podman rootless : sur Arch, vérifie les plages subuid/subgid et le fonctionnement rootless, puis s’arrête avec des instructions si une plage manque ; sur Kali/Debian, installe notamment `uidmap`, `slirp4netns` et `fuse-overlayfs`, sans vérifier ni configurer explicitement les plages subuid/subgid. Vérifie au préalable que Podman rootless fonctionne pour ton utilisateur ; sur Arch, ajoute les plages indiquées par l’installateur si nécessaire, reconnecte-toi puis relance-le.
4. Copie l'application dans `$HOME/.local/share/next-friends`
5. Configure le fichier .desktop pour le menu des applications
6. Prépare PostgreSQL et le runner C

## Lancement depuis le menu

Après installation, l'application apparaît dans le menu des applications sous le nom **Ft_Next**.

Au premier lancement, il suffit de saisir un nom de blaze (blaze = identifiant unique, généralement ton pseudo) pour créer un profil local.
