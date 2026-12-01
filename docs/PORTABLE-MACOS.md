# Ft_Next portable et installable — macOS Apple Silicon

> Nouvelle cible en cours de validation : le packaging, l'installation et la
> mise à jour macOS sont construits et testés par la CI sur `macos-15`
> (Apple Silicon), mais pas encore éprouvés sur des postes réels. Seuls les Mac
> **Apple Silicon (arm64)** sont pris en charge ; les Mac Intel ne le sont pas.

## Prérequis

- macOS 12 ou plus récent, sur puce Apple (M1 ou ultérieure).
- **Podman** installé (Podman Desktop, l'installateur officiel ou
  `brew install podman`) avec une **machine Podman locale** déjà créée —
  requis seulement pour **compiler** (runner C) ou pour **migrer une
  progression PostgreSQL héritée** ; le premier lancement hors compilation
  fonctionne sans machine Podman :

  ```sh
  podman machine init
  ```

  Ft_Next ne crée, ne renomme et ne répare jamais de machine. Une machine
  existante et arrêtée est démarrée au lancement, après vérification que sa
  connexion est bien locale (boucle locale, port, clé SSH, utilisateur et
  socket identiques à ceux de la machine). Une connexion distante, ou plusieurs
  machines plausibles sans `FT_NEXT_PODMAN_CONNECTION`, sont refusées.
- Les lanceurs ajoutent `/opt/podman/bin`, `/usr/local/bin` et
  `/opt/homebrew/bin` au `PATH` : une application lancée depuis le Finder ou
  le Dock ne reçoit que le `PATH` système.

Le runtime **Node.js 22.23.5** officiel (signé et notarisé par le projet
Node.js) est embarqué ; aucun Node, npm ni Xcode n'est requis.

## Assets

| Usage | Asset |
| --- | --- |
| Installation recommandée | `Ft_Next-vVERSION-darwin-arm64-install.run` |
| Portable | `Ft_Next-vVERSION-darwin-arm64.tar.gz` |
| Mise à jour intégrée (ne pas lancer) | `Ft_Next-vVERSION-darwin-arm64.update.gz` |

Vérifier les SHA-256 avec le `SHA256SUMS` de la même release.

## Installation (recommandée)

Depuis le Terminal, sans `sudo` :

```sh
sh ~/Downloads/Ft_Next-vVERSION-darwin-arm64-install.run
```

- Destination par défaut : `~/Library/Application Support/Ft_Next`
  (`--target CHEMIN` pour une autre racine neuve ; une cible existante est
  toujours refusée).
- Une application `~/Applications/Ft_Next.app` est créée si elle n'existe pas
  déjà (jamais écrasée). Elle ne fait qu'appeler `launch-desktop.sh` de la
  racine installée ; elle n'est pas signée mais, créée localement, elle n'est
  pas en quarantaine. `--no-shortcuts` évite sa création.
- Lancement manuel : `launch.sh` dans la racine installée.

## Portable et quarantaine Gatekeeper

Une archive téléchargée par un navigateur puis extraite par le Finder transmet
l'attribut de quarantaine à tous ses fichiers ; Gatekeeper refuserait alors des
binaires embarqués non notarisés (par exemple esbuild, utilisé par tsx).
`launch.sh` le détecte et s'arrête avec une explication, **sans lever la
quarantaine à ta place**. Deux options :

1. Préférer l'installateur `.run` ci-dessus, qui extrait sa charge utile sans
   la placer en quarantaine.
2. Si tu fais confiance à l'archive (SHA-256 vérifié), lever toi-même la
   quarantaine de la racine extraite, puis relancer :

   ```sh
   xattr -dr com.apple.quarantine "/chemin/vers/Ft_Next"
   ./launch.sh
   ```

Ft_Next n'a pas de certificat Apple Developer : ni l'archive ni l'installateur
ne sont signés ou notarisés. Ne pas désactiver Gatekeeper globalement.

## Lancement, arrêt et données

Identiques à Linux : le superviseur démarre en arrière-plan, ouvre le navigateur
(`open`), et s'arrête par **Quitter Ft_Next** ou
`runtime/bin/node scripts/supervisor.mjs --stop`. L'image du runner est
préparée à la première compilation, pas au démarrage ; sur une racine SQLite
fraîche, l'arrêt n'appelle aucune commande Podman. Les erreurs de démarrage
d'un lancement sans terminal sont affichées par une alerte macOS (`osascript`)
et journalisées dans `.local/logs/`.

Le runner monte le dossier d'exercice dans la machine Podman (partage de
`$HOME` par défaut) en lecture seule ; la racine d'installation doit donc rester
sous ton dossier utilisateur. Ne pas déplacer la racine après le premier
lancement : les services l'identifient par son chemin.

## Mises à jour

Le manifeste macOS est publié à part (`update-manifest-darwin-arm64.json`) pour
ne pas casser les clients Linux/Windows 0.4.0, qui refusent tout
`update-manifest.json` contenant une troisième plateforme. Le reste du
protocole (consentement, vérifications, bascule supervisée) est identique ; voir
[Releases et mises à jour](RELEASES.md).
