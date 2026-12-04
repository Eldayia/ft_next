# État du projet Ft_Next

## Fonctionnel

- Connexion locale par blaze, sans mot de passe.
- Stockage local SQLite persistant (`.local/ft-next.db`, `node:sqlite`, WAL, écritures sérialisées) : ni PostgreSQL ni Podman pour l'usage courant.
- Migration unique PostgreSQL→SQLite d'une racine héritée (`.local/db.json`) au démarrage, volume legacy préservé, `db.json` renommé `db.json.migrated` après succès.
- Graphe de compétences et recommandations explicables.
- Atelier C avec brouillon persistant, compilation et tests isolés.
- Runner : succès, mauvaise sortie, compilation, timeout et fonctions interdites.
- Tentative → Evidence → MasteryState → nouvelle recommandation.
- Modes Libre, Normal et Hard pour tous les exercices, sans prérequis. Les suggestions de préparation restent facultatives.
- Sprint chronométré d’environ 20 minutes (3 à 6 exercices) avec bilan.
- Bilans de session : erreurs nommées en français avec un conseil, et rubrique « Ce qui revient » reliée à la bonne leçon.
- Date d’examen facultative : compte à rebours et recommandations renforcées sur les 30 derniers jours.
- Leçons pilotées par données, code à gauche et explication à droite.
- Lecture d'une leçon enregistrée sans augmenter la maîtrise.
- Examen blanc : 5 niveaux, un exercice tiré au hasard par niveau, 3 h, points progressifs, résultats masqués puis post-mortem.
- Export / import local de la progression depuis Compte et réglages.
- Progression : maîtrise, rétention, transfert, robustesse et historique.
- Intégration historique au menu des applications (`com.ft_next.training.desktop`).

## Distribution et mises à jour — implémentation en cours

Le code du chantier comporte désormais :

- Packaging natif Linux x64 / Windows x64, runtime embarqué Node.js 26.14.0,
  application React/Express et dépendances de production ; pas de npm/build
  sur le poste utilisateur.
- Serveur compilé `dist/server/index.js` (esbuild, paquets npm externes),
  exécuté directement par `npm start` et par les releases ; sa cible esbuild
  reste volontairement basse (`node22`), un choix conservateur, alors que le
  runtime embarqué et le prérequis des sources sont désormais Node.js 26 ;
  `tsx`/`pg` restent des dépendances réelles mais inutilisées à l'exécution
  (payload de compatibilité exigé par l'empreinte legacy des anciens updaters).
- Stockage SQLite embarqué (`node:sqlite`) en `.local/ft-next.db` ; l'image du
  runner est préparée paresseusement à la première compilation et un runner
  indisponible répond 503 sans enregistrer de Run ni d'Evidence.
- Migration unique PostgreSQL→SQLite d'une racine héritée (`.local/db.json`)
  via `scripts/migrate-postgres.mjs` : conteneur `ft-next-db` et volume
  `ft-next-postgres` préservés (jamais supprimés), `db.json` renommé
  `db.json.migrated` après succès ; `FT_NEXT_SKIP_PG_MIGRATION=1` est un
  contournement explicite vers une base vide.
- Archives portables avec `launch.sh` / `launch.cmd`, installation utilisateur
  neuve hors ligne et raccourcis ; payload Linux auto-extractible, setup Windows
  Inno Setup **non signé** (aucun certificat fourni).
- Même bootstrap/superviseur pour les modes `portable` et `installed`,
  marqueur `.local/installation.json` de schéma 1 et protocole de mise à jour 1.
- Vérification de la dernière release stable `Eldayia/ft_next`, consentement
  explicite, préparation vérifiée, coordination des brouillons et des onglets,
  refus pendant activité incompatible, redémarrage et reconnexion de l'interface.
- Bundles de mise à jour bornés `ftnext-gzip-v1`, manifeste et SHA-256,
  helper hors payload, journal, sauvegarde du code et récupération/rollback.
  Ce mécanisme n'est ni une signature des releases ni une sauvegarde de
  `.local/`. L'empreinte legacy des services (fichiers `SERVICE_FILES`,
  dont `scripts/services.ts`, `scripts/seccomp-runner.json` et
  `src/server/db.ts`) reste calculée sur des fichiers réels mais inutilisés
  à l'exécution ; `fingerprintScheme:2` (empreinte déclarée par la release)
  est une préparation implémentée, non publiée.
- Workflows prévus pour tests complets/E2E sous Linux, build/tests purs et
  packaging/smoke natifs sous Windows et macOS Apple Silicon (`macos-15`) ;
  assemblage des trois plateformes (manifeste macOS séparé) avant
  publication du brouillon. `contents: write` est limité au job de publication.

**Ces éléments ne constituent pas des validations acquises.** À confirmer par la
validation finale : alignement des noms d'assets et des interfaces entre lots,
tests de mise à jour et de récupération, exécution des workflows GitHub, essai
sur Linux cible et essai Windows réel avec WSL2 / Podman / runner C. Le smoke
Windows de packaging ne prouve pas le fonctionnement complet de la VM Podman.
L'exécution de nouveaux tests présents dans le dépôt doit être vérifiée dans
les commandes/sélections CI finales, pas déduite de leur seule présence.

Podman reste à préparer séparément (Linux local/rootless ; Windows VM locale
WSL2) mais n'est requis que pour le runner et la migration héritée : une
installation fraîche démarre et fonctionne sans lui, et l'arrêt d'une racine
SQLite fraîche n'appelle aucune commande Podman. Les installateurs refusent
les cibles existantes/actives/Git et n'adoptent pas les anciennes installations
source. Leur migration contrôlée **au même chemin**, avec sauvegardes, reste
hors couverture. `.local/` contient désormais la base vivante `ft-next.db` :
à conserver et sauvegarder. Le volume `ft-next-postgres` et le conteneur
`ft-next-db` d'une installation migrée ne reçoivent plus d'écritures : ils
restent l'historique d'avant migration, à préserver, jamais à supprimer.

Aucune nouvelle release, création de tag ou opération de push n'a été effectuée
dans ce chantier ; ces opérations demandent une autorisation explicite.
Voir [Installation](docs/INSTALLATION.md) et [Releases et mises à jour](docs/RELEASES.md).

## Contenu actuel

Exercices actifs : les 104 entrées du catalogue disposent désormais d’un énoncé, d’un starter, de tests visibles et cachés (vérifiés par la suite de tests), d’indices, d’une solution de référence et d’un harness exécutable.

Cartographie publique : 72/72 références de la banque communautaire recensée dans le rapport sont implémentées et activées dans le Content Registry.

Catalogue Ft_Next total actuel : 104 entrées actives (socle original, cartographie publique, exercice préparatoire malloc et packs additionnels : Rank 02, Rank 03, Rank 04, Piscine et variantes d’entraînement), avec 104 compétences suivies. Voir `docs/PUBLIC_COVERAGE.md`.

Leçons (26) : fondamentaux, nombres/putnbr, pointeurs, strings, argc/argv, parsing, mémoire ; pour les exercices d’examen de niveau 1 et 2 : sortie exacte, alphabet et chiffres, arité des arguments, transformation de caractères ; pour les niveaux 3 à 5 : bits, ensembles de caractères, découpage en mots, fonctions de chaînes, arithmétique, bases numériques, tableaux d’entiers, listes chaînées, tri et grilles, piles et interpréteurs ; dans les packs d’exercices : fonctions variadiques et lecture de stdin, tampons/lectures partielles/lignes, retour arrière, processus fork/tubes/exec, parseurs par descente récursive. Les 104 compétences et les 104 exercices sont reliés à une leçon.

## Vérification

Commandes de vérification du projet (cette liste n'est pas un compte rendu
d'exécution du chantier de release) :

- `npm run test:unit` : suite portable sans Podman, PostgreSQL ni vrai `.local/`.
- `npm run test:services` : tests du runner réel (Podman requis).
- `npm run test:e2e` : boucle principale, leçons, préparation C (axe → exercice → fiche), simulation, bilan/révision et persistance du profil (Chromium ; scénarios de compilation : Podman).
- `npm run build` : TypeScript + bundle Vite + serveur compilé `dist/server/index.js`.
- Fichier de menu installé : `~/.local/share/applications/com.ft_next.training.desktop`.

## Partiel / prochaines étapes

- Calibrer la difficulté des exercices et des leçons avec les usages réels.
- Le moteur adaptatif est volontairement transparent et simple ; pas de ML opaque.
- La projection d'examen reste une estimation prudente, jamais une prédiction de note.
- Pas d'application mobile, OAuth 42, cloud sync, gamification ou LLM central pour l'instant.
- Terminer les validations de distribution et de mise à jour décrites dans
  `docs/RELEASES.md`, puis préparer une publication explicitement autorisée.

## Architecture retenue

Monolithe TypeScript local + SQLite (`.local/ft-next.db` via `node:sqlite`),
avec Code Runner Podman séparé, initialisé à la demande à la première
compilation. Les écrans consomment tous le même état métier persistant.
