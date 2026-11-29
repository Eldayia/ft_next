# IDE externe

Chaque tentative peut être travaillée dans l'éditeur de ton choix. En **mode IDE**, le fichier sur disque fait foi et l'éditeur de l'application passe en lecture seule : il n'y a jamais d'édition des deux côtés en même temps. La compilation et la note passent toujours par l'application.

## Emplacement

`~/ft_next_rendu/<slug-blaze>-<6 hex de l'id>/<exercice>/<fichier>.c` (`%USERPROFILE%\ft_next_rendu\…` sous Windows).

- Seule la variable d'environnement `FT_NEXT_WORKSPACE_DIR` (chemin absolu) change la racine. Elle est refusée si elle contient le dossier d'installation ou s'il la contient ; sous Windows elle doit aussi rester dans `%USERPROFILE%`.
- Sous POSIX, la racine et chaque dossier doivent appartenir à ton compte et ne pas être modifiables par le groupe ou les autres (`0o022`), sinon l'accès est refusé (le nettoyage ignore aussi ces dossiers).
- Le blaze est « slugifié » (ASCII `[a-z0-9_-]`, 24 caractères) et suffixé par l'id : `../` ou `/` ne peuvent pas sortir de la racine.
- Les dossiers sont en 0700 et les fichiers écrits par Ft_Next en 0600.
- Un marqueur `.ft_next.json` (8 Ko max, schéma strict, relu comme une donnée non fiable) mémorise la tentative, le hash de la dernière synchronisation et les fichiers créés par Ft_Next.
- Fichiers bonus en Libre et Normal : `Makefile` (`make`, `make check`, `make symbols`, `make clean`), `main.c` (squelette sans harness ni cas cachés), `prototype.h`, `README.txt`. Dans tous les modes : `subject.txt`. En Hard et simulation, rien d'autre que le rendu et `subject.txt`.

## Cycle de vie

| Action | Effet |
|---|---|
| Activer (`POST /attempts/:id/workspace {mode:'ide'}`) | Écrit le code si le fichier est absent ou inchangé depuis la dernière synchro ; ne fait rien s'il est identique ; sinon **409 `WORKSPACE_CONFLICT`** avec `size`, `mtimeMs` et les options. |
| Résoudre un conflit (`resolve`) | `keep-app` renomme le fichier du disque en `<f>.ft_next-<AAAAMMJJThhmmssZ>.bak` puis écrit la version de l'application ; `keep-file` sauvegarde d'abord la version de l'application dans `<f>.ft_next-app-<AAAAMMJJThhmmssZ>.bak` puis importe le fichier du disque (qui n'est alors jamais « owned » : le nettoyage ne le supprimera pas). Rien n'est détruit. La réponse d'une activation réussie porte `backup` et `warnings` (fichier bonus préexistant non créé par Ft_Next : conservé, jamais « owned »). |
| Synchroniser (`POST …/workspace/sync`) | Renvoie toujours `{mode, code, hash, changed}` (`code` = code de la tentative après synchro). Le disque est comparé en lecture seule ; la transaction n'est prise que si le contenu diffère. Refusée (409) si le marqueur désigne une autre tentative ou un autre utilisateur. Pilotée par le client (focus, ~2 s, avant compiler/terminer) ; aucun watcher serveur n'écrit en base. Le marqueur est écrit après le COMMIT. |
| `GET …/workspace` | Lecture seule : chemin, existence, taille, différence. Non compté comme mutation par `lifecycle`. |
| Compiler / Terminer | Relisent le disque dans la transaction ; `body.code` est ignoré. `abandon` n'échoue jamais sur un fichier illisible. |
| `POST …/draft` | **409 `IDE_MODE`** (protège un onglet resté en retard). |
| Désactiver (`mode:'app'`) | Import final du disque ; `force:true` quitte le mode même si le fichier est illisible (le code de l'application est conservé). |

Un événement `workspace_ide_enabled {attemptId, mode}` est enregistré, sans effet sur le score. Hard et simulation sont autorisés (l'examen réel se passe dans vim ou emacs) ; l'interface doit conseiller de désactiver l'autocomplétion et l'IA de l'IDE.

Lecture du fichier : pas de lien symbolique (lstat par composant, `realpath` contenu dans la racine, `O_NOFOLLOW` ou comparaison dev/ino sous Windows), fichier régulier, 256 Ko maximum, UTF-8 strict (BOM retiré), CRLF converti en LF, octet nul refusé, 60 000 caractères maximum. Écriture : fichier temporaire `wx` 0600 puis `rename`.

## Nettoyage prudent

Au démarrage, à l'activation, au début d'une tentative et via `POST /workspaces/cleanup`. Seule une tentative **existante en base et terminée** est concernée (tentative inconnue : tout est conservé). Seuls les fichiers créés par Ft_Next **dont le hash n'a pas changé** sont supprimés : chacun est d'abord renommé en `.ft_next-trash-<aléa>`, son hash est recalculé, puis il est supprimé ou restauré. Le marqueur et le dossier vide partent ensuite (`rmdir`, jamais récursif) ; si `rmdir` échoue (EBUSY), le marqueur est remis. `POST /workspaces/cleanup` ne traite et ne rapporte que le profil courant ; le démarrage traite tous les profils. Le reste (fichier modifié, `a.out`, `.idea`, `.bak`, swap vim…) est conservé et listé dans la réponse. Les dossiers d'une tentative en cours ne sont jamais touchés. Le nettoyage ne fait que lire la base.

## Lancement : modèle de sécurité

- `POST …/workspace/open {editor}` n'accepte qu'un id d'énumération (`vscode`, `vscodium`, `clion`, `zed`, `sublime`, `gvim`, `nvim`, `vim`, `emacs`, `custom`, `folder`). Le client ne fournit jamais de chemin ni d'argument.
- `spawn(bin, argv, {shell:false, detached:true, stdio:'ignore', cwd})` puis `unref()`. Pas de `which` : le serveur parcourt `PATH` (entrées relatives ignorées), `~/.local/bin`, `/snap/bin`, les exports flatpak et les scripts JetBrains Toolbox.
- Environnement nettoyé : `FT_NEXT_*`, `ELECTRON_*`, `VSCODE_*`, `npm_*`, `NODE_OPTIONS`, `NODE_PATH`, `NEXT_PORT`, `NEXT_TEST_DATABASE` sont retirés.
- Vim, Neovim et gVim sont lancés avec `--cmd 'set nomodeline'` et `--cmd 'autocmd BufReadPre * setlocal nomodeline'` ; Emacs avec `enable-local-variables :none` et `enable-local-eval nil` : le contenu peut provenir d'un autre blaze.
- Linux sans `DISPLAY` ni `WAYLAND_DISPLAY` : toutes les entrées graphiques sont « indisponibles ». Terminal détecté dans l'ordre : `terminal.argv` d'`editor.json`, `$TERMINAL -e`, `xdg-terminal-exec`, kitty/foot, alacritty/ghostty/konsole/tilix/xterm (`-e`), wezterm (`start --cwd dir --`), gnome-terminal/ptyxis (`--`), xfce4-terminal (`-x`), `x-terminal-emulator -e`.
- Windows : seuls les `.exe` sont lancés (Node refuse `.cmd`/`.bat` sans shell). VS Code : `Code.exe` dans le parent d'une entrée PATH seulement si elle contient `code.cmd`, ou dans `%LOCALAPPDATA%\Programs\Microsoft VS Code`. Terminaux : `wt.exe -w new nt -d <dir> nvim.exe …`, ou lancement direct dans une nouvelle console si un chemin contient `;`. `explorer.exe` renvoie 1 même en cas de succès : sa sortie est ignorée.
- La réponse attend l'événement `spawn` puis une fenêtre de 1,5 s : `ENOENT` donne « introuvable », une sortie en erreur dans ce délai est signalée.
- Limites de débit **par utilisateur** (429) : `/open` 1 lancement / 2 s et 20 / 10 min ; `/workspaces/cleanup` 1 / s et 30 / 10 min ; `/workspace/sync` 300 / min. Les hôtes et origines sont déjà filtrés (`127.0.0.1`/`localhost`, JSON obligatoire, cookie `SameSite=Strict`). Le risque résiduel est un autre compte de la machine qui ouvrirait une fenêtre d'éditeur : aucun contenu exécutable n'est choisi par l'appelant.

## `.local/editor.json`

La seule commande libre. Elle ne se règle **jamais** par l'API (l'API n'a pas de mot de passe et tout compte local peut joindre 127.0.0.1). Chemin : `.local/editor.json` dans le dossier d'installation, ou `FT_NEXT_EDITOR_CONFIG` (tests). `GET /api/editors` relit le fichier à chaque appel (bouton « Recharger »).

```json
{"version":1,
 "custom":{"label":"Mon éditeur","argv":["/chemin/absolu/ou/nom","--goto","{file}:{line}","{dir}"],"terminal":false},
 "terminal":{"argv":["kitty"]}}
```

- `argv` est un **tableau** (jamais une chaîne, jamais un shell). Placeholders `{file}`, `{dir}`, `{line}` (=1), substitués à l'intérieur des éléments.
- Limites : 32 éléments, 1024 caractères chacun, 16 384 au total ; fichier de 64 Ko maximum.
- Le premier élément est un chemin absolu ou un nom du `PATH`, pas un chemin relatif.
- POSIX : fichier régulier, propriétaire = utilisateur du processus, aucun droit d'écriture groupe/autres (`chmod 600`) ; il est ouvert une fois, contrôlé par `fstat` et lu sur le même descripteur ; son dossier parent doit aussi t'appartenir sans écriture groupe/autres. Windows : `.bat`, `.cmd` et `.ps1` refusés.
- `terminal: true` lance la commande dans le terminal détecté ; `terminal.argv` est le préfixe d'un terminal personnalisé (la commande y est ajoutée), sous Linux comme sous Windows (`.exe` uniquement).
- `GET /api/editors` n'expose pas de chemin absolu inutile : `editor.json` est affiché relatif à l'installation, la racine des rendus avec `~`.

## Scénarios manuels

Linux :
1. Activer le mode IDE sur un exercice Libre : le dossier contient le rendu, `Makefile`, `main.c`, `prototype.h`, `README.txt`, `subject.txt`, `.ft_next.json`.
2. « Ouvrir dans … » avec VS Code puis Neovim (terminal) ; modifier et enregistrer : le contenu apparaît dans l'application en ~2 s, `Compiler` utilise le disque.
3. Enregistrer un fichier non UTF-8 : message clair, `abandon` fonctionne toujours.
4. Désactiver, modifier le fichier à la main, réactiver : 409 ; tester « Garder l'app » (`.bak` créé) puis « Garder le fichier ».
5. Sans `DISPLAY` : tous les éditeurs graphiques sont indisponibles, le chemin reste copiable.
6. Terminer la tentative puis relancer l'application : les fichiers non modifiés disparaissent, `a.out` et les `.bak` restent.

Windows :
1. Avec `code.cmd` seul dans le PATH et `Code.exe` installé : VS Code s'ouvre via `Code.exe`.
2. Neovim dans Windows Terminal ; avec un `;` dans le chemin (`FT_NEXT_WORKSPACE_DIR=C:\a;b`) : repli en console directe.
3. « Ouvrir le dossier » ouvre l'explorateur sans afficher d'erreur.
4. `editor.json` avec un `.cmd` : refus expliqué dans la section Compte.
5. Enregistrer depuis un éditeur qui écrit en CRLF + BOM : le contenu importé est en LF sans BOM.

## Limites connues

- Ft_Next n'a pas de mot de passe : sur une machine multi-comptes, un autre compte local peut se connecter sous ton blaze, donc réécrire ton fichier de rendu (dans la limite des droits du système de fichiers) ou ouvrir ton éditeur. N'utilise pas Ft_Next sur une machine partagée avec des comptes non fiables.
- Le confinement par `lstat` puis ouverture garde une fenêtre de course théorique contre un autre processus du même compte ; `O_NOFOLLOW` couvre le dernier composant.
- Le code importé depuis le disque n'est jamais exécuté par Ft_Next hors du runner ; un IDE qui exécute le projet (tâches, plugins) reste sous ta responsabilité.
