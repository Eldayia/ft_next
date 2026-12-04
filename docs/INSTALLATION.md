# Installation de Ft_Next

> Nouvelle distribution Linux / Windows / macOS en cours d'implémentation. Le code
> d'installation et de mise à jour existe ; les validations finales et la
> publication restent à effectuer. Voir `PROJECT_STATUS.md` et
> [Releases et mises à jour](RELEASES.md).

## Prérequis à préparer séparément

- Linux x64 : bibliothèques compatibles avec le binaire officiel Node.js ;
  **Podman local/rootless opérationnel** (subuid/subgid, espaces de noms
  utilisateur) requis seulement pour **compiler** (runner C) ou pour **migrer
  une progression PostgreSQL héritée**.
- Windows 10/11 x64 : **WSL2 et machine Podman locale déjà configurés et
  opérationnels** — requis dans les mêmes cas seulement (runner, migration
  héritée). Leur installation, démarrage initial et autorisation relèvent
  d'une préparation séparée, éventuellement avec l'administrateur.
- macOS Apple Silicon (arm64, macOS 12+) : **Podman et une machine Podman
  locale déjà créée** (`podman machine init`), pour les mêmes cas seulement.
  Une machine arrêtée est démarrée à la première compilation ; aucune n'est
  créée ni réparée. Voir [Portable et installable macOS](PORTABLE-MACOS.md).
- Un navigateur récent. La coordination des mises à jour entre onglets nécessite
  les API Web Locks et BroadcastChannel ; sans elles, l'application ne doit pas
  forcer une mise à jour intégrée.
- Internet n'est pas requis pour un premier lancement sans compilation : il
  sert aux mises à jour et à la préparation de l'image du runner à la première
  compilation si elle est absente.

Les distributions embarquent **Node.js 26.14.0**, React/Express, l'interface
préconstruite et les dépendances de production. Aucun Node/npm système, build,
GTK/WebKit ou Python n'est requis pour ce nouveau parcours. Les installateurs
n'installent pas de paquets système ni Podman, et ne créent/réparent pas
silencieusement de VM ou de configuration WSL2. Une racine fraîche démarre et
fonctionne sans Podman ; les données vivent dans `.local/ft-next.db` (SQLite).

## Choisir portable ou installé

Remplacer `VERSION` par la version stable exacte dans les noms ci-dessous.
Télécharger les assets correspondants de `Eldayia/ft_next` et vérifier les
SHA-256 avec le `SHA256SUMS` de la même release avant exécution.
Les hashs et HTTPS ne sont pas une signature d'éditeur ; voir [les limites
de confiance](RELEASES.md#intégrité-et-limites-de-confiance).

| Plateforme | Portable | Installable hors ligne |
| --- | --- | --- |
| Linux x64 | `Ft_Next-vVERSION-linux-x64.tar.gz` | `Ft_Next-vVERSION-linux-x64-install.run` |
| Windows x64 | `Ft_Next-vVERSION-win32-x64.zip` | `Ft_Next-vVERSION-win32-x64-setup.exe` |
| macOS Apple Silicon | `Ft_Next-vVERSION-darwin-arm64.tar.gz` | `Ft_Next-vVERSION-darwin-arm64-install.run` |

### Portable

Extraire l'archive dans son **emplacement final et stable**, puis lancer
`./launch.sh` sous Linux et macOS ou `launch.cmd` sous Windows. Sous macOS,
une archive extraite par le Finder est en quarantaine : `launch.sh` le signale
sans la lever (voir [macOS](PORTABLE-MACOS.md#portable-et-quarantaine-gatekeeper)). Ne pas extraire une
nouvelle archive par-dessus une installation existante, surtout active.
Le portable n'est pas une application à déplacer après chaque utilisation :
les services persistants identifient sa racine par son chemin.

### Installation utilisateur neuve

Sous Linux, lancer le payload auto-extractible sans `sudo` :

```sh
chmod +x Ft_Next-vVERSION-linux-x64-install.run
./Ft_Next-vVERSION-linux-x64-install.run
```

Une archive Linux extraite permet aussi `./install.sh`.
Sous macOS, lancer `sh Ft_Next-vVERSION-darwin-arm64-install.run` depuis le
Terminal ; il crée `~/Applications/Ft_Next.app` s'il n'existe pas. Ni
l'installateur ni l'application ne sont signés ou notarisés par Apple.
Sous Windows, lancer le setup utilisateur Inno Setup, ou, depuis l'archive
extraite, `Install-Ft_Next.cmd` / `Install-Ft_Next.ps1`.
Le runtime embarqué est utilisé dans tous les cas, sans téléchargement npm/build.
L'installation des fichiers est hors ligne ; ce n'est pas la promesse que les
images Podman sont déjà disponibles hors ligne.

**Le setup Windows est NON SIGNÉ : aucun certificat n'est fourni.**
SmartScreen ou la politique du poste peut avertir/bloquer son exécution.
Ne pas désactiver les protections du poste pour contourner un blocage ; faire
vérifier la provenance et la politique applicable par l'administrateur.

Les destinations par défaut sont :

- Linux : `~/.local/share/ft_next`
- Windows : `%LOCALAPPDATA%\Ft_Next`
- macOS : `~/Library/Application Support/Ft_Next`

Ces chemins sont des identifiants persistants depuis la release suivant 0.1.1 ;
ne plus les renommer sans migration. Des raccourcis utilisateur sont créés si
possible, sans écraser un raccourci existant. À défaut, lancer `launch-desktop.sh`
/ `launch-desktop.cmd` dans la racine installée (`launch.sh` / `launch.cmd`
restent valables).

**Installation neuve uniquement :** une cible déjà existante, même vide, est
refusée ; une installation active ne peut pas être écrasée et les checkouts Git
sont refusés. Seule exception : un `$HOME` lui-même versionné dans Git (setup
dotfiles) ne bloque pas, la vérification ne parcourant que le répertoire
d'installation et ses ancêtres strictement sous le home ; un vrai checkout
situé sous le home reste refusé. Les scripts ne suppriment ni `.local/` ni les
volumes Podman. Ne pas supprimer le dossier historique, changer sa destination
ou déplacer sa racine pour contourner ce refus.

## Anciennes installations et checkout source

Une ancienne installation, y compris au chemin par défaut, n'est **pas
automatiquement adoptée** par le nouvel installateur ou l'updater. La transition
nécessite une procédure contrôlée **en place au même chemin** :

1. Sauvegarder la progression depuis l'application, puis arrêter proprement
   l'application et vérifier les autres onglets/processus.
2. Prévoir une copie de sécurité du code et de `.local/` (la base vivante
   `ft-next.db` s'y trouve, secrets compris). Protéger les fichiers secrets.
3. Faire valider une migration compatible avec les verrous, l'identité de racine,
   les services et les données existantes avant tout remplacement.

**Cette procédure de migration n'est pas fournie ni validée actuellement.**
Ne pas fabriquer manuellement un marqueur d'installation, supprimer `.git`,
réinstaller à côté pour « récupérer » les services ou copier une archive sur les
sources en supposant que cela réalise l'adoption.

## Migration PostgreSQL héritée (une seule fois)

Une installation qui possède encore `.local/db.json` (base PostgreSQL du
conteneur `ft-next-db`) est migrée automatiquement vers `.local/ft-next.db`
au démarrage : `npm start` lance `scripts/runtime-services.mjs`, qui exécute
`scripts/migrate-postgres.mjs`.

- Podman peut être requis **une fois** pour démarrer l'ancien conteneur et
  lire son historique. En cas d'échec (Podman absent, conteneur introuvable,
  PostgreSQL non prêt), le démarrage s'arrête avec une erreur explicite :
  **aucune donnée n'est jamais écrasée en silence.** Relancer ensuite la
  migration (`node scripts/migrate-postgres.mjs`) ou, en connaissance de
  cause, définir `FT_NEXT_SKIP_PG_MIGRATION=1` pour démarrer avec une base
  SQLite vide — l'historique hérité est alors ignoré, pas supprimé.
- Après succès : un marqueur `migrated-from-postgres.json` est écrit et le
  secret `db.json` est renommé `db.json.migrated`. La base vivante devient
  SQLite ; le conteneur `ft-next-db` et le volume `ft-next-postgres` ne
  reçoivent plus d'écritures et ne sont **jamais supprimés** : ils restent
  l'historique d'avant migration.
- Conséquence pour les sauvegardes : après la migration, **une copie de
  `.local/` protège la progression** (fichier `ft-next.db`) ; le volume
  hérité n'est plus écrit et ne sert plus de source de vérité.

## Lancement et arrêt

Portable et installé utilisent le même bootstrap et superviseur de protocole 1.
Le superviseur lance `scripts/runtime-services.mjs` (préparation SQLite, ou
migration héritée décrite plus haut), puis le serveur (`dist/server/index.js`
dans une release). Une racine fraîche n'invoque jamais Podman au démarrage ;
l'image du runner est préparée à la première compilation. Lancé par
`launch.sh` / `launch.cmd`, il démarre en arrière-plan (détaché), ouvre
l'application dans le navigateur et rend la main. Si l'ouverture échoue,
utiliser l'URL affichée.

- Écoute : `127.0.0.1` uniquement.
- Port : `FT_NEXT_PORT`, puis `NEXT_PORT`, puis `4318`.
- Un port occupé ou une autre instance incompatible provoque un refus, pas
  l'écrasement d'un processus.
- Un second lancement réutilise l'instance en marche et ouvre son URL.
- Arrêt : bouton **Quitter Ft_Next** de l'interface (visible seulement en
  lancement supervisé, avec confirmation), ou
  `runtime/bin/node scripts/supervisor.mjs --stop` depuis la racine
  (`runtime\node.exe scripts\supervisor.mjs --stop` sous Windows). Le raccourci
  Linux « Quitter Ft_Next » exécute cette même commande.
- Quitter n'arrête l'ancien conteneur PostgreSQL `ft-next-db` (`podman stop`,
  sans suppression) que s'il existe encore et porte l'étiquette `app.ft_next`
  de cette racine ; sur une racine SQLite fraîche, l'arrêt n'appelle aucune
  commande Podman. Une passation de mise à jour ou un retour arrière ne
  l'arrête pas.
- Fermer seulement un onglet navigateur n'arrête pas le serveur.
- Ancien mode au premier plan : `FT_NEXT_FOREGROUND=1 ./launch.sh` (Ctrl+C
  arrête alors le superviseur et, le cas échéant, l'ancien conteneur hérité,
  comme tout signal d'arrêt).
- `FT_NEXT_NOTIFY=1` force, `FT_NEXT_NOTIFY=0` supprime la notification
  desktop (ou la boîte de dialogue Windows) des erreurs de démarrage.
- Journaux : `.local/logs/supervisor.log` (superviseur détaché, rotation vers
  `.1` au-delà de 2 Mio) et `.local/logs/launcher.log` (raccourcis Linux et
  Windows). Les erreurs de démarrage affichent le code, les dernières lignes
  utiles et le chemin du journal.
- Raccourcis : Linux `com.ft_next.training.desktop` (`Terminal=false`, lance
  `launch-desktop.sh`) ; Windows `Ft_Next.lnk` (lance `launch-desktop.cmd`,
  console minimisée). Ces raccourcis ne sont pas réécrits par une mise à jour
  automatique et l'installateur ne remplace jamais un raccourci existant : un
  raccourci créé par la 0.1.1 lance l'ancienne installation. Pour passer de la
  0.1.1 à la release suivante : exporter sa progression (**Compte et
  réglages** → **Exporter ma progression**) avant de désinstaller, puis
  l'importer (**Importer une sauvegarde…**) dans la nouvelle installation ;
  arrêter/supprimer l'ancien conteneur `next-friends-db` (il occupe
  `127.0.0.1:54330`, la création de `ft-next-db` échouerait) ; supprimer les
  anciens raccourcis (`~/.local/share/applications/com.ft_next.training.desktop`
  et sa copie Bureau ; `Ft_Next.lnk` Windows). Ne supprimer l'ancien volume
  qu'après l'export : il contient la progression. Voir `docs/RELEASES.md`.
- Les données ne sont pas supprimées à l'arrêt : base `.local/` et, s'il
  existe encore, volume PostgreSQL hérité.

- La validation Podman (nécessaire seulement pour le runner et la migration
  héritée) exige sous Linux un moteur local/rootless, sans connexion distante.
  Sous Windows, seule une connexion vérifiée vers une machine Podman locale est
  acceptée ; un serveur distant arbitraire n'est pas un substitut. Une ambiguïté
  ou un échec de vérification refuse la compilation (503) sans bloquer le reste
  de l'application. Voir le code/diagnostic final du lanceur pour les paramètres
  de sélection pris en charge ; ne pas modifier les connexions globales à
  l'aveugle.

Au premier lancement, saisir un blaze crée un profil local sans mot de passe.
Les profils ne sont pas des comptes en ligne.

## Données et identité à préserver

- `.local/installation.json` : marqueur de schéma `1`, `mode: portable|installed`,
  `platform: linux-x64|win32-x64`, `updaterProtocol: 1`.
- **Base vivante : `.local/ft-next.db`** (SQLite, avec ses `-wal`/`-shm`).
  Une copie de `.local/` protège désormais la progression ; ne pas publier ce
  dossier.
- `.local/db.json.migrated` : secret renommé après la migration héritée ; le
  reste de `.local/` contient configuration, état opérationnel et journaux.
- Volume Podman `ft-next-postgres` et conteneur `ft-next-db` : **historique
  PostgreSQL d'avant migration**, plus écrits — à préserver, jamais à
  supprimer ; leur étiquette propriétaire liée au chemin racine reste à
  conserver.
- Menu Linux : `com.ft_next.training.desktop`.

Ne pas déplacer/renommer la racine après le premier lancement, y compris entre
deux mises à jour ; ne pas supprimer les volumes ni réinitialiser Podman pour
résoudre un refus d'installation.

## Mettre à jour et sauvegarder

Les installations gérées compatibles proposent une mise à jour consentie depuis
l'interface : préparer, enregistrer les brouillons de chaque onglet, puis
mettre à jour et redémarrer. Les activités incompatibles ou les onglets non
prêts doivent être traités avant de réessayer.

`FT_NEXT_UPDATE_CHECK=0` désactive le réseau de mise à jour sans désactiver
l'application locale. Le mécanisme, ses refus de compatibilité, le rollback de
code et les cas nécessitant une intervention sont détaillés dans
[Releases et mises à jour](RELEASES.md). Ne pas relancer l'installateur neuf
pour mettre à jour une cible existante.

L'export JSON de progression reste disponible dans **Compte et réglages**
(un fichier par blaze, format 1). Une copie du dossier `.local/` — la base
SQLite `ft-next.db` s'y trouve — est la sauvegarde des données. Le rollback
de l'updater concerne le code uniquement : il ne touche pas `.local/`.
