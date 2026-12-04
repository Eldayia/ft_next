<div align="center">

<img src="public/ft_next.svg" alt="Logo Ft_Next" width="96" height="96" />

# Ft_Next

**Une application locale pour s'entraîner au C, à son rythme, sans compte en ligne.**

[![CI](https://github.com/Eldayia/ft_next/actions/workflows/ci.yml/badge.svg)](https://github.com/Eldayia/ft_next/actions/workflows/ci.yml)
[![Dernière release](https://img.shields.io/github/v/release/Eldayia/ft_next)](https://github.com/Eldayia/ft_next/releases)
![Plateformes](https://img.shields.io/badge/plateformes-Linux%20%7C%20Windows%20%7C%20macOS-informational)
![Node.js 26](https://img.shields.io/badge/Node.js-26-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![SQLite](https://img.shields.io/badge/donn%C3%A9es-SQLite%20locale-003B57?logo=sqlite&logoColor=white)
![Podman](https://img.shields.io/badge/Podman-runner%20facultatif-892CA0?logo=podman&logoColor=white)

</div>

## Sommaire

- [Présentation](#présentation)
- [Fonctionnalités](#fonctionnalités)
- [Installation](#installation)
  - [Prérequis](#prérequis)
  - [Release Linux, Windows ou macOS](#release-linux-windows-ou-macos)
  - [Depuis les sources](#depuis-les-sources)
- [Utilisation](#utilisation)
  - [Éditeur de code](#éditeur-de-code)
  - [IDE externe](#ide-externe)
- [Architecture rapide](#architecture-rapide)
- [Tests](#tests)
- [Releases et mises à jour](#releases-et-mises-à-jour)
- [Documentation](#documentation)
- [Limites et avertissements](#limites-et-avertissements)

## Présentation

Ft_Next est une application locale d'entraînement au C. Elle propose des exercices avec énoncé, starter, tests locaux, indices et solution de référence, puis adapte les recommandations à ta progression.

- **Sans profil préchargé** : saisis simplement ton blaze au lancement. Il n'y a pas de mot de passe.
- **Données locales** : ta progression reste sur ton ordinateur.
- **Code exécuté en isolation** : chaque tentative est compilée et testée dans un conteneur Podman dédié.

## Fonctionnalités

- **104 exercices C** du catalogue (Piscine, Rank 02, Rank 03, Rank 04, historique, fondamentaux et variantes d'entraînement), tous accessibles en modes **Libre**, **Normal** et **Hard**, sans prérequis. Les suggestions d'exercices préparatoires restent facultatives.
- **Atelier de code** avec brouillon persistant, éditeur CodeMirror 6 (Standard, Vim ou Emacs), compilation et tests isolés. Le runner détecte la réussite, une mauvaise sortie, une erreur de compilation, un timeout et l'usage de fonctions interdites.
- **IDE externe** : travaille un exercice dans ton propre éditeur, Ft_Next compile ce que tu enregistres. Détails dans [Utilisation](#ide-externe).
- **Banque d'examens rangée par parcours et niveau** : Piscine (niveaux 1 à 4), Rank 02 (niveaux 1 à 4), Rank 03 et Rank 04 (niveaux 1 et 2), Historique et Fondamentaux. Les projets du tronc commun `ft_printf` et `get_next_line` ne sont pas proposés, pas plus que les rangs supérieurs Rank 05 (C++) et Rank 06 (`mini_serv`), exclus volontairement. Détail dans [docs/PUBLIC_COVERAGE.md](docs/PUBLIC_COVERAGE.md).
- **26 leçons** pilotées par données : code à gauche, explication à droite. Une leçon peut être relue sans augmenter la maîtrise.
- **Sprint chronométré** d'environ 20 minutes (3 à 6 exercices) avec bilan de session.
- **Recommandations explicables** à partir d'un graphe de compétences (104 compétences suivies).
- **Date d'examen facultative** : compte à rebours sur l'accueil et recommandations renforcées sur les 30 derniers jours.
- **Examen blanc** : profil générique (5 niveaux, 3 heures) et profils **Rank 02** (4 niveaux, 2 heures), **Rank 03** et **Rank 04** (2 niveaux, 3 heures chacun), avec un sujet tiré au hasard par niveau parmi les sujets actuels du rang.
- **Export et import** de la progression depuis **Compte et réglages**.

> [!NOTE]
> Ft_Next ne reproduit pas officiellement une banque privée ou garantie de sujets d'examen.

## Installation

### Prérequis

| Élément | Linux x64 | Windows 10/11 x64 | macOS Apple Silicon (12+) |
| --- | --- | --- | --- |
| Podman | Optionnel au premier lancement : requis seulement pour **compiler** (runner C) ou pour **migrer une progression PostgreSQL héritée** | Machine Podman locale avec WSL2 opérationnel — mêmes cas seulement | Machine Podman locale créée (`podman machine init`) — mêmes cas seulement |
| Navigateur | Récent | Récent | Récent |
| Internet | Mises à jour et préparation de l'image du runner à la première compilation si absente | Idem | Idem |

Un premier lancement sans compilation fonctionne sans Podman ni Internet : les données vivent dans une base SQLite locale (`.local/ft-next.db`).

> [!IMPORTANT]
> Podman reste un prérequis à préparer séparément dès que tu compiles. Les installateurs Ft_Next n'installent ni Podman, ni paquets système, ne demandent pas `sudo` et ne créent pas de machine Podman. Sur un poste administré, fais valider cette préparation par ton support informatique.

> [!NOTE]
> Une installation existante qui possède encore `.local/db.json` (base PostgreSQL héritée) est migrée **une seule fois** vers `.local/ft-next.db` au démarrage (`scripts/migrate-postgres.mjs`, lancé par `npm start`). Podman peut être requis une fois pour lire l'ancien conteneur `ft-next-db` ; celui-ci et son volume `ft-next-postgres` sont préservés (jamais supprimés), et `db.json` devient `db.json.migrated` après succès. `FT_NEXT_SKIP_PG_MIGRATION=1` démarre volontairement avec une base vide : l'historique hérité est alors ignoré. Après la migration, la base vivante est SQLite : sauvegarde `.local/`.

### Release Linux, Windows ou macOS

Les releases sont publiées sur la page [Releases](https://github.com/Eldayia/ft_next/releases). Remplace `VERSION` par la version stable exacte et vérifie les sommes SHA-256 avec `SHA256SUMS` avant d'exécuter un fichier.

| Système | Portable (sans installation) | Installation utilisateur neuve |
| --- | --- | --- |
| Linux x64 | `Ft_Next-vVERSION-linux-x64.tar.gz`, puis `./launch.sh` | `Ft_Next-vVERSION-linux-x64-install.run` |
| Windows x64 | `Ft_Next-vVERSION-win32-x64.zip`, puis `launch.cmd` | `Ft_Next-vVERSION-win32-x64-setup.exe` |
| macOS Apple Silicon | `Ft_Next-vVERSION-darwin-arm64.tar.gz`, puis `./launch.sh` | `sh Ft_Next-vVERSION-darwin-arm64-install.run` |

- Les archives embarquent **Node.js 26.14.0** et l'application préconstruite : aucun Node, npm ou build n'est requis sur ton poste.
- Les chemins d'installation par défaut sont `~/.local/share/ft_next` (Linux), `%LOCALAPPDATA%\Ft_Next` (Windows) et `~/Library/Application Support/Ft_Next` (macOS, avec `~/Applications/Ft_Next.app`).
- Les installateurs refusent une cible existante, active ou située dans un checkout Git. Seule exception : un `$HOME` lui-même versionné dans Git (setup dotfiles) ne bloque pas, la vérification s'arrêtant au répertoire home. Ne supprime pas et ne déplace pas une ancienne installation pour contourner ce refus.

> [!WARNING]
> **Le setup Windows n'est pas signé** : aucun certificat n'est fourni. Windows SmartScreen peut afficher un avertissement ou bloquer l'exécution.

> [!NOTE]
> La distribution Linux/Windows/macOS est en cours de validation finale. Le détail des procédures est dans [docs/INSTALLATION.md](docs/INSTALLATION.md), [docs/PORTABLE-LINUX.md](docs/PORTABLE-LINUX.md) et [docs/PORTABLE-MACOS.md](docs/PORTABLE-MACOS.md). Sous macOS, Podman doit disposer d'une machine locale (`podman machine init`) ; l'installateur et l'archive ne sont ni signés ni notarisés par Apple.

### Depuis les sources

Ce parcours est destiné aux développeurs. Il nécessite Node.js 26.0.0 ou plus (imposé par `.npmrc` avec `engine-strict`). Podman n'est requis que pour les tests du runner réel et la migration héritée.

```bash
git clone https://github.com/Eldayia/ft_next.git
cd ft_next
npm install
npm run services              # prépare .local/ft-next.db (SQLite, node:sqlite) ; sans Podman sur une racine fraîche
npm run build                 # vérifie TypeScript, écrit l'interface dans dist/ et compile dist/server/index.js
npm start                     # runtime-services puis dist/server/index.js
```

- `npm run services` (`scripts/runtime-services.mjs`) ne démarre jamais PostgreSQL et ne construit jamais l'image du runner : celle-ci est préparée paresseusement à la première compilation. Sur une racine héritée (`.local/db.json`), il lance la migration PostgreSQL→SQLite décrite plus haut.
- `npm run dev` lance uniquement le serveur en mode watch (tsx) et sert `dist/` : lance `npm run build` au préalable. Sur une racine héritée, la préparation `runtime-services` doit avoir été faite avant.

## Utilisation

1. Lance l'application : `./launch.sh` ou `launch.cmd` pour une release (le lanceur rend la main et ouvre le navigateur), `npm start` depuis les sources.
2. Saisis ton blaze. Si tu le réutilises sur la même machine, Ft_Next recharge ton historique local.
3. Choisis un exercice ou un Sprint, puis travaille dans l'atelier.

Le serveur écoute uniquement sur `127.0.0.1`. Le port est déterminé dans cet ordre : `FT_NEXT_PORT`, puis `NEXT_PORT`, puis `4318`.

```bash
FT_NEXT_PORT=4400 npm start
```

> [!TIP]
> Une release tourne en arrière-plan : aucun terminal à garder ouvert. Pour l'arrêter, utilise **Quitter Ft_Next** dans le menu latéral (avec confirmation), ou depuis la racine de Ft_Next : `runtime/bin/node scripts/supervisor.mjs --stop` (Linux, macOS) ou `runtime\node.exe scripts\supervisor.mjs --stop` (Windows). Un second lancement ouvre l'instance déjà en marche. À la sortie explicite, l'ancien conteneur PostgreSQL `ft-next-db` est arrêté (`podman stop`, sans suppression) **seulement** s'il existe encore et appartient à cette installation ; sur une racine SQLite fraîche, aucune commande Podman n'est appelée. Fermer seulement l'onglet du navigateur n'arrête pas le serveur.

> [!NOTE]
> Les raccourcis Linux et Windows créés à l'installation ne sont pas réécrits par la mise à jour automatique. Un raccourci créé par la 0.1.1 lance l'ancienne installation (ancien nom, terminal ouvert) : supprime-le avant d'installer la release suivante, qui ne remplace jamais un raccourci existant, ou lance `launch-desktop.sh` / `launch-desktop.cmd`. Avant de désinstaller la 0.1.1, exporte ta progression (**Compte et réglages** → **Exporter ma progression**) puis importe-la dans la nouvelle installation ; arrête l'ancien conteneur `next-friends-db` (il occupe `127.0.0.1:54330`) et conserve l'ancien volume tant que l'import n'est pas vérifié : il contient la progression. Détails : `docs/RELEASES.md`.

**Thème.** Le sélecteur (écran d'entrée et **Compte et réglages**) propose Catppuccin Mocha (défaut), Catppuccin Macchiato, Catppuccin Frappé, Catppuccin Latte (clair), Sombre classique, Clair neutre et Automatique (Mocha ou Latte selon ton appareil). Le choix est mémorisé dans le navigateur.

**Navigation.** Chaque écran a son adresse (`#/apprendre/entrainement`, `#/simuler`, etc.) : le bouton Retour du navigateur, le rechargement et le fil d'Ariane fonctionnent.

**Raccourcis clavier.** `Alt+1` à `Alt+5` : Maintenant, Apprendre, Simuler, Progrès, Compte. `/` : rechercher un exercice. `?` : aide (la liste complète s'y trouve). `Alt+U` : aller à la mise à jour. `Échap` : revenir depuis une fiche ou une leçon. Ils sont inactifs dans un champ de saisie, dans l'éditeur de code, pendant une session et pendant une mise à jour.

**Sauvegarde.** Dans **Compte et réglages**, **Exporter ma progression** enregistre ton parcours dans un fichier `.json` (un fichier par blaze, format 1), et **Importer une sauvegarde** le restaure (sur le même ordinateur ou un autre), en remplaçant la progression du blaze connecté. Une copie complète du dossier `.local/` est une sauvegarde encore plus large : la base vivante `ft-next.db` s'y trouve. Le volume `ft-next-postgres` d'une installation migrée n'est plus écrit : c'est un historique, à conserver.

### Éditeur de code

L'atelier utilise **CodeMirror 6** en langage C. Il n'y a ni vérification de syntaxe ni infobulle : le compilateur reste la seule source de retour.

| Action | Effet |
| --- | --- |
| `Tab` | Insère une tabulation (largeur 4). Sur une sélection, indente les lignes. |
| `Maj` + `Tab` | Désindente la sélection. |
| `Ctrl` + `Entrée` | Compile et teste. |
| `Ctrl` + `F` | Ouvre la recherche dans le code. |
| `Ctrl` + `Alt` + `H` | Insère l'en-tête 42, ou met à jour sa ligne `Updated:` s'il existe déjà. |
| `:w` / `:make` (mode Vim) | Enregistre le brouillon / compile et teste. |

- **Raccourcis** au choix dans **Compte et réglages** → **Éditeur** : Standard (défaut), **Vim** ou **Emacs**.
- **En-tête 42** : login et e-mail se règlent au même endroit. Sans login, Ft_Next écrit `marvin` et `marvin@42.fr`.
- **Police** : monospace du système (défaut), Liberation Mono, DejaVu Sans Mono, Consolas ou Menlo. Taille de 12 à 22 px (14 px par défaut).
- **Autres réglages** : retour à la ligne (désactivé par défaut), fermeture automatique des parenthèses, accolades et guillemets (activée par défaut), complétion des mots-clés C et des fonctions autorisées (désactivée par défaut). Ils sont mémorisés dans ce navigateur.
- **Hard et simulation** : la fermeture automatique et la complétion sont toujours désactivées, quel que soit le réglage.
- L'éditeur est en lecture seule pendant une action en cours (compilation, fin de tentative) et en mode IDE externe.

### IDE externe

**Ouvrir dans mon IDE** (atelier, au-dessus du code) fait travailler l'exercice dans ton éditeur. Ft_Next écrit le fichier dans `~/ft_next_rendu/` (`%USERPROFILE%\ft_next_rendu\` sous Windows), dans un dossier propre à ta tentative. En mode IDE, le fichier sur disque fait foi : Ft_Next relit le code toutes les 2 secondes, l'éditeur intégré passe en lecture seule et **Compiler et tester** utilise le disque.

- **Éditeurs proposés** : VS Code, VSCodium, CLion, Zed, Sublime Text et gVim (fenêtres), Neovim, Vim et Emacs (dans un terminal), ainsi que « Ouvrir le dossier ». Un éditeur absent apparaît comme indisponible. Le préféré se choisit dans **Compte et réglages** → **IDE externe**, où l'on voit aussi les éditeurs détectés.
- **Ouverture automatique** : si cette option est cochée, un exercice neuf s'ouvre dans l'éditeur préféré dans les 15 secondes suivant son démarrage, avant toute compilation.
- **Commande personnalisée** : seul le fichier `.local/editor.json` (dans le dossier d'installation) la définit, jamais l'interface ni l'API. Il doit être non modifiable par le groupe ou les autres (`chmod 600`). Exemple, tel qu'affiché par l'application :

```json
{"version":1,"custom":{"label":"Mon éditeur","argv":["/usr/bin/mon-editeur","{file}"],"terminal":false}}
```

- **Conflit** : si un autre fichier existe déjà à cet endroit, Ft_Next propose de garder le fichier du disque ou la version de l'application. Rien n'est supprimé : la version écartée est sauvegardée dans un fichier `.bak` du même dossier.
- **Fichiers bonus** : en Libre et Normal, `Makefile`, `main.c` (squelette sans cas cachés), `prototype.h` et `README.txt`. Dans tous les modes, `subject.txt`. En Hard et en simulation, seul le rendu est créé, avec `subject.txt`.
- **Nettoyage** : **Compte et réglages** → **IDE externe** → **Nettoyer les dossiers terminés** supprime les dossiers des tentatives terminées, sauf les fichiers que tu as modifiés ou ajoutés.
- En Hard et en simulation, désactive l'autocomplétion et l'assistant IA de ton IDE : ils n'existent pas à l'examen.

Ft_Next n'a pas de mot de passe : sur un ordinateur partagé, lis les limites avant usage. Le détail du cycle de vie, de la sécurité du lancement et des scénarios de test est dans [docs/EXTERNAL_IDE.md](docs/EXTERNAL_IDE.md).

## Architecture rapide

Ft_Next est un **monolithe modulaire TypeScript** : une interface React, une API Express locale, un moteur d'apprentissage et une base SQLite locale (`node:sqlite`, `.local/ft-next.db`). Le runner de code C est le seul composant séparé, initialisé à la demande.

```text
UI (React) → API locale (Express) → Session / Learning Engine → SQLite (.local/ft-next.db)
                                  ↘ CodeRunner → Podman → cc + tests
```

| Dossier | Contenu |
| --- | --- |
| `src/core/` | Moteur d'apprentissage, sessions, types |
| `src/server/` | API Express, base SQLite, runner, mises à jour |
| `src/ui/` | Interface React |
| `content/` | Exercices, leçons et simulations (format décrit dans `docs/CONTENT_FORMAT.md`) |
| `scripts/` | Préparation des données, migration PostgreSQL→SQLite, lanceurs, packaging et mises à jour |
| `tests/` | Tests (`*.test.ts`) et E2E (`*.e2e.ts`) |
| `docs/` | Documentation technique et produit |

Les releases exécutent directement le serveur compilé `dist/server/index.js` ; en sources, `npm run dev` lance le même serveur via tsx. `tsx` et `pg` restent des dépendances réelles mais ne sont pas utilisées à l'exécution du serveur compilé : les anciens updaters exigent leur présence (empreinte legacy des services).

Le runner exécute le code utilisateur sans réseau, avec système de fichiers en lecture seule, capacités retirées, utilisateur non-root et limites de ressources. Son image est construite ou vérifiée à la première compilation, pas au démarrage : sans Podman, l'application démarre et une compilation répond 503 sans enregistrer de résultat. L'API n'écoute que sur `127.0.0.1` ; la base est un simple fichier local ; le runner n'a aucun identifiant de base de données. Détails dans [docs/RUNNER_SECURITY.md](docs/RUNNER_SECURITY.md).

## Tests

| Commande | Usage |
| --- | --- |
| `npm run test:unit` | Suite portable : tous les `tests/*.test.ts` sauf les tests du runner réel. Ni Podman, ni PostgreSQL, ni le vrai `.local/` |
| `npm run test:services` | Tests du runner réel (`tests/runner.test.ts`, `tests/runner-solutions.test.ts`) : Podman requis |
| `npm test` | Suite complète `tests/*.test.ts` (runner réel inclus : Podman requis) |
| `npx tsx --test tests/<nom>.test.ts` | Un fichier de test ciblé |
| `npm run build` | Vérification TypeScript, interface Vite puis serveur compilé `dist/server/index.js` |
| `npm run test:e2e` | Scénarios navigateur (Chromium) ; les scénarios de compilation exigent Podman |
| `npm run test:all` | `test:unit`, `test:services`, `build`, puis E2E |

`tests/test-server.ts` démarre chaque serveur de test avec une base SQLite jetable (`FT_NEXT_DB_PATH`) dans un dossier temporaire : pas de PostgreSQL ni de `db.json`, et jamais le vrai `.local/`.

> [!NOTE]
> Les E2E utilisent Chromium. Si l'exécutable n'est pas détecté, définis `NEXT_E2E_BROWSER` avec le chemin d'un navigateur compatible.

## Releases et mises à jour

Une release publiée est aussi une source de mise à jour : Ft_Next peut proposer la dernière version stable, mais ne l'applique jamais sans ton consentement. Une activité incompatible (Hard, simulation) ou un onglet non prêt bloque l'opération.

- Désactiver la vérification réseau : `FT_NEXT_UPDATE_CHECK=0`. Une panne GitHub n'empêche pas l'usage local.
- Conserve le **même chemin racine** et le dossier `.local/` : la base vivante `ft-next.db` s'y trouve. Ne supprime jamais le volume `ft-next-postgres` ni le conteneur `ft-next-db` d'une installation migrée : ils ne sont plus écrits, mais ils restent l'historique d'avant migration.
- Le retour arrière de l'updater ne concerne que le code, jamais `.local/` : exporte malgré tout ta progression avant une opération risquée.

**Publier une version** : lance le workflow *Portable and installable release* sur `main` avec `publish=true` et un niveau `bump` (`patch`, `minor`, `major`) ou une `version` explicite. Le workflow fixe la version, crée le commit et le tag, teste, puis publie les paquets Linux, Windows et macOS dans la même exécution :

```sh
gh workflow run release.yml --ref main -f publish=true -f bump=patch
```

Le détail des assets, du protocole de mise à jour et de la publication est dans [docs/RELEASES.md](docs/RELEASES.md).

## Documentation

| Document | Contenu |
| --- | --- |
| [INSTALLATION.md](docs/INSTALLATION.md) | Parcours d'installation, données à préserver, transition |
| [PORTABLE-LINUX.md](docs/PORTABLE-LINUX.md) | Archive portable Linux x64 |
| [PORTABLE-MACOS.md](docs/PORTABLE-MACOS.md) | Portable et installateur macOS Apple Silicon |
| [RELEASES.md](docs/RELEASES.md) | Assets de release, mises à jour intégrées |
| [RUNNER_SECURITY.md](docs/RUNNER_SECURITY.md) | Isolation du runner C |
| [CONTENT_FORMAT.md](docs/CONTENT_FORMAT.md) | Format des exercices et des leçons |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Architecture détaillée |
| [DOMAIN.md](docs/DOMAIN.md) | Domaine et règles pédagogiques |
| [LEARNING_ENGINE.md](docs/LEARNING_ENGINE.md) | Moteur d'apprentissage adaptatif |
| [SKILL_GRAPH.md](docs/SKILL_GRAPH.md) | Graphe de compétences |
| [PUBLIC_COVERAGE.md](docs/PUBLIC_COVERAGE.md) | Couverture de la banque communautaire |
| [DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | Système graphique |
| [ROADMAP.md](docs/ROADMAP.md) | Feuille de route |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | État du projet |

## Limites et avertissements

- Ft_Next est une édition locale pour un usage entre amis : pas d'application mobile, pas de synchronisation cloud, pas de connexion OAuth 42.
- Les profils ne sont pas des comptes en ligne. Les données restent sur l'ordinateur.
- La projection d'examen est une estimation prudente, jamais une prédiction de note.
- La distribution Linux/Windows/macOS, les mises à jour intégrées et les workflows de release sont en cours de validation finale (voir [PROJECT_STATUS.md](PROJECT_STATUS.md)).
- Sous Windows et macOS, seule une connexion vérifiée vers une machine Podman locale est acceptée (runner et migration héritée uniquement).
- Ne supprime pas le volume Podman `ft-next-postgres` ni le conteneur `ft-next-db` : depuis la migration PostgreSQL→SQLite, ils ne sont plus la base vivante (désormais `.local/ft-next.db`), mais ils restent l'historique d'avant migration.
