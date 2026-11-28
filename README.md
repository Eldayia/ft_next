<div align="center">

<img src="public/ft_next.svg" alt="Logo Ft_Next" width="96" height="96" />

# Ft_Next

**Une application locale pour s'entraîner au C, à son rythme, sans compte en ligne.**

[![CI](https://github.com/Eldayia/ft_next/actions/workflows/ci.yml/badge.svg)](https://github.com/Eldayia/ft_next/actions/workflows/ci.yml)
[![Dernière release](https://img.shields.io/github/v/release/Eldayia/ft_next)](https://github.com/Eldayia/ft_next/releases)
![Plateformes](https://img.shields.io/badge/plateformes-Linux%20%7C%20Windows-informational)
![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Podman](https://img.shields.io/badge/Podman-runner-892CA0?logo=podman&logoColor=white)

</div>

## Sommaire

- [Présentation](#présentation)
- [Fonctionnalités](#fonctionnalités)
- [Installation](#installation)
  - [Prérequis](#prérequis)
  - [Release Linux ou Windows](#release-linux-ou-windows)
  - [Depuis les sources](#depuis-les-sources)
- [Utilisation](#utilisation)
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

- **76 exercices C** du catalogue, tous accessibles en modes **Libre**, **Normal** et **Hard**, sans prérequis. Les suggestions d'exercices préparatoires restent facultatives.
- **Atelier de code** avec brouillon persistant, compilation et tests isolés. Le runner détecte la réussite, une mauvaise sortie, une erreur de compilation, un timeout et l'usage de fonctions interdites.
- **21 leçons** pilotées par données : code à gauche, explication à droite. Une leçon peut être relue sans augmenter la maîtrise.
- **Sprint chronométré** d'environ 20 minutes (3 à 6 exercices) avec bilan de session.
- **Recommandations explicables** à partir d'un graphe de compétences (82 compétences suivies).
- **Date d'examen facultative** : compte à rebours sur l'accueil et recommandations renforcées sur les 30 derniers jours.
- **Examen blanc** : 5 niveaux sur 3 heures, un exercice tiré au hasard par niveau.
- **Export et import** de la progression depuis **Compte et réglages**.

> [!NOTE]
> Ft_Next ne reproduit pas officiellement une banque privée ou garantie de sujets d'examen.

## Installation

### Prérequis

| Élément | Linux x64 | Windows 10/11 x64 |
| --- | --- | --- |
| Podman | Moteur local/rootless opérationnel (subuid/subgid, espaces de noms utilisateur) | Machine Podman locale avec WSL2 opérationnel |
| Navigateur | Récent | Récent |
| Internet | Premier démarrage (images des services) et mises à jour | Idem |

> [!IMPORTANT]
> Podman est un prérequis à préparer séparément. Les installateurs Ft_Next n'installent ni Podman, ni paquets système, ne demandent pas `sudo` et ne créent pas de machine Podman. Sur un poste administré, fais valider cette préparation par ton support informatique.

### Release Linux ou Windows

Les releases sont publiées sur la page [Releases](https://github.com/Eldayia/ft_next/releases). Remplace `VERSION` par la version stable exacte et vérifie les sommes SHA-256 avec `SHA256SUMS` avant d'exécuter un fichier.

| Système | Portable (sans installation) | Installation utilisateur neuve |
| --- | --- | --- |
| Linux x64 | `Ft_Next-vVERSION-linux-x64.tar.gz`, puis `./launch.sh` | `Ft_Next-vVERSION-linux-x64-install.run` |
| Windows x64 | `Ft_Next-vVERSION-win32-x64.zip`, puis `launch.cmd` | `Ft_Next-vVERSION-win32-x64-setup.exe` |

- Les archives embarquent **Node.js 22.23.5** et l'application préconstruite : aucun Node, npm ou build n'est requis sur ton poste.
- Les chemins d'installation par défaut sont `~/.local/share/ft_next` (Linux) et `%LOCALAPPDATA%\Ft_Next` (Windows).
- Les installateurs refusent une cible existante, active ou située dans un checkout Git. Ne supprime pas et ne déplace pas une ancienne installation pour contourner ce refus.

> [!WARNING]
> **Le setup Windows n'est pas signé** : aucun certificat n'est fourni. Windows SmartScreen peut afficher un avertissement ou bloquer l'exécution.

> [!NOTE]
> La distribution Linux/Windows est en cours de validation finale. Le détail des procédures est dans [docs/INSTALLATION.md](docs/INSTALLATION.md) et [docs/PORTABLE-LINUX.md](docs/PORTABLE-LINUX.md).

### Depuis les sources

Ce parcours est destiné aux développeurs. Il nécessite Node.js 22 et Podman.

```bash
git clone https://github.com/Eldayia/ft_next.git
cd ft_next
npm install
npx tsx scripts/services.ts   # crée .local/db.json, démarre PostgreSQL et construit l'image du runner
npm run build                 # vérifie TypeScript puis écrit l'interface dans dist/
npm start
```

- `scripts/services.ts` démarre PostgreSQL sur `127.0.0.1:54330` et construit l'image du runner. Ne supprime pas les données Podman existantes.
- `npm run dev` lance uniquement le serveur en mode watch. Il sert `dist/` : lance `npm run build` au préalable.
- Les anciens scripts `INSTALL_KALI.sh`, `INSTALL_ARCH.sh` et `INSTALL_WINDOWS.bat` correspondent au parcours historique depuis les sources, avec modifications système. Ce ne sont pas les installateurs de release.

## Utilisation

1. Lance l'application : `./launch.sh` ou `launch.cmd` pour une release (le lanceur rend la main et ouvre le navigateur), `npm start` depuis les sources.
2. Saisis ton blaze. Si tu le réutilises sur la même machine, Ft_Next recharge ton historique local.
3. Choisis un exercice ou un Sprint, puis travaille dans l'atelier.

Le serveur écoute uniquement sur `127.0.0.1`. Le port est déterminé dans cet ordre : `FT_NEXT_PORT`, puis `NEXT_PORT`, puis `4318`.

```bash
FT_NEXT_PORT=4400 npm start
```

> [!TIP]
> Une release tourne en arrière-plan : aucun terminal à garder ouvert. Pour l'arrêter, utilise **Quitter Ft_Next** dans le menu latéral (avec confirmation), ou depuis la racine de Ft_Next : `runtime/bin/node scripts/supervisor.mjs --stop` (Linux) ou `runtime\node.exe scripts\supervisor.mjs --stop` (Windows). Un second lancement ouvre l'instance déjà en marche. Quitter arrête aussi le conteneur PostgreSQL `ft-next-db` (`podman stop` ; données et volume `ft-next-postgres` conservés). Fermer seulement l'onglet du navigateur n'arrête pas le serveur.

> [!NOTE]
> Les raccourcis Linux et Windows créés à l'installation ne sont pas réécrits par la mise à jour automatique. Un raccourci créé par la 0.1.1 lance l'ancienne installation (ancien nom, terminal ouvert) : supprime-le avant d'installer la release suivante, qui ne remplace jamais un raccourci existant, ou lance `launch-desktop.sh` / `launch-desktop.cmd`. Avant de désinstaller la 0.1.1, exporte ta progression (**Compte et réglages** → **Exporter ma progression**) puis importe-la dans la nouvelle installation ; arrête et supprime l'ancien conteneur `next-friends-db` (il occupe `127.0.0.1:54330`) et ne supprime l'ancien volume qu'après cet export. Détails : `docs/RELEASES.md`.

**Thème.** Le sélecteur (écran d'entrée et menu latéral) propose Catppuccin Mocha (défaut), Catppuccin Macchiato, Catppuccin Frappé, Catppuccin Latte (clair), Sombre classique, Clair neutre et Automatique (Mocha ou Latte selon ton appareil). Le choix est mémorisé dans le navigateur.

**Navigation.** Chaque écran a son adresse (`#/apprendre/entrainement`, `#/simuler`, etc.) : le bouton Retour du navigateur, le rechargement et le fil d'Ariane fonctionnent.

**Raccourcis clavier.** `Alt+1` à `Alt+5` : Maintenant, Apprendre, Simuler, Progrès, Compte. `/` : rechercher un exercice. `?` : aide. `Alt+U` : aller à la mise à jour. `Échap` : revenir depuis une fiche ou une leçon. Ils sont inactifs dans un champ de saisie, pendant une session et pendant une mise à jour.

**Sauvegarde.** Dans **Compte et réglages**, **Exporter ma progression** enregistre ton parcours dans un fichier `.json`, et **Importer une sauvegarde** le restaure (sur le même ordinateur ou un autre), en remplaçant la progression du blaze connecté. Exporte avant de réinstaller Podman ou de changer d'ordinateur.

## Architecture rapide

Ft_Next est un **monolithe modulaire TypeScript** : une interface React, une API Express locale, un moteur d'apprentissage et PostgreSQL. Le runner de code C est le seul composant séparé.

```text
UI (React) → API locale (Express) → Session / Learning Engine → PostgreSQL
                                  ↘ CodeRunner → Podman → cc + tests
```

| Dossier | Contenu |
| --- | --- |
| `src/core/` | Moteur d'apprentissage, sessions, types |
| `src/server/` | API Express, base de données, runner, mises à jour |
| `src/ui/` | Interface React |
| `content/` | Exercices, leçons et simulations (format décrit dans `docs/CONTENT_FORMAT.md`) |
| `scripts/` | Services Podman, lanceurs, packaging et mises à jour |
| `tests/` | Tests unitaires (`*.test.ts`) et E2E (`*.e2e.ts`) |
| `docs/` | Documentation technique et produit |

Le runner exécute le code utilisateur sans réseau, avec système de fichiers en lecture seule, capacités retirées, utilisateur non-root et limites de ressources. PostgreSQL et l'API n'écoutent que sur localhost ; le runner n'a aucun identifiant de base de données. Détails dans [docs/RUNNER_SECURITY.md](docs/RUNNER_SECURITY.md).

## Tests

Les tests unitaires et E2E nécessitent les services locaux : lance `npx tsx scripts/services.ts` au préalable. `tests/test-server.ts` lit `.local/db.json` et se connecte à PostgreSQL sur le port `54330` ; il crée une base `ft_next_test_*` aléatoire et la supprime à la fermeture.

| Commande | Usage |
| --- | --- |
| `npm test` | Tests unitaires (moteur, runner, sessions, auth, mises à jour) |
| `npx tsx --test tests/runner.test.ts` | Un fichier de test ciblé |
| `npm run build` | Vérification TypeScript puis build de l'interface |
| `npm run test:e2e` | Scénarios navigateur (Chromium) |
| `npm run test:all` | `npm test`, puis build, puis E2E |

> [!NOTE]
> Les E2E utilisent Chromium. Si l'exécutable n'est pas détecté, définis `NEXT_E2E_BROWSER` avec le chemin d'un navigateur compatible.

## Releases et mises à jour

Une release publiée est aussi une source de mise à jour : Ft_Next peut proposer la dernière version stable, mais ne l'applique jamais sans ton consentement. Une activité incompatible (Hard, simulation) ou un onglet non prêt bloque l'opération.

- Désactiver la vérification réseau : `FT_NEXT_UPDATE_CHECK=0`. Une panne GitHub n'empêche pas l'usage local.
- Conserve le **même chemin racine**, le dossier `.local/` et les volumes Podman.
- Le retour arrière protège le code, **pas la base de données** : exporte ta progression avant une mise à jour.

**Publier une version** : lance le workflow *Portable and installable release* sur `main` avec `publish=true` et un niveau `bump` (`patch`, `minor`, `major`) ou une `version` explicite. Le workflow fixe la version, crée le commit et le tag, teste, puis publie les paquets Linux et Windows dans la même exécution :

```sh
gh workflow run release.yml --ref main -f publish=true -f bump=patch
```

Le détail des assets, du protocole de mise à jour et de la publication est dans [docs/RELEASES.md](docs/RELEASES.md).

## Documentation

| Document | Contenu |
| --- | --- |
| [INSTALLATION.md](docs/INSTALLATION.md) | Parcours d'installation, données à préserver, transition |
| [PORTABLE-LINUX.md](docs/PORTABLE-LINUX.md) | Archive portable Linux x64 |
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
- La distribution Linux/Windows, les mises à jour intégrées et les workflows de release sont en cours de validation finale (voir [PROJECT_STATUS.md](PROJECT_STATUS.md)).
- Sous Windows, seule une connexion vérifiée vers une machine Podman locale est acceptée.
- Ne supprime pas le volume Podman `ft-next-postgres` ni le conteneur `ft-next-db` : ils contiennent la base de données.
