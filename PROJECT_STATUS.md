# État du projet Ft_Next

## Fonctionnel

- Connexion locale par blaze, sans mot de passe.
- PostgreSQL local persistant via Podman.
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

- Packaging natif Linux x64 / Windows x64, runtime embarqué Node.js 22.23.5,
  application React/Express et dépendances de production ; pas de npm/build
  sur le poste utilisateur.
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
  Ce mécanisme n'est ni une signature des releases ni une sauvegarde PostgreSQL.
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
WSL2). Les installateurs refusent les cibles existantes/actives/Git et n'adoptent
pas les anciennes installations source. Leur migration contrôlée **au même
chemin**, avec sauvegardes, reste hors couverture. `.local/`, le volume
`ft-next-postgres`, le conteneur `ft-next-db` et l'étiquette propriétaire
liée à la racine doivent être conservés.

Aucune nouvelle release, création de tag ou opération de push n'a été effectuée
dans ce chantier ; ces opérations demandent une autorisation explicite.
Voir [Installation](docs/INSTALLATION.md) et [Releases et mises à jour](docs/RELEASES.md).

## Contenu actuel

Exercices actifs : les 76 entrées du catalogue disposent désormais d’un énoncé, d’un starter, de tests visibles et cachés (vérifiés par la suite de tests), d’indices, d’une solution de référence et d’un harness exécutable.

Cartographie publique : 72/72 références de la banque communautaire recensée dans le rapport sont implémentées et activées dans le Content Registry.

Catalogue Ft_Next total actuel : 76 entrées actives (socle original, cartographie publique et exercice préparatoire malloc), avec 82 compétences suivies. Voir `docs/PUBLIC_COVERAGE.md`.

Leçons (21) : fondamentaux, nombres/putnbr, pointeurs, strings, argc/argv, parsing, mémoire ; pour les exercices d’examen de niveau 1 et 2 : sortie exacte, alphabet et chiffres, arité des arguments, transformation de caractères ; pour les niveaux 3 à 5 : bits, ensembles de caractères, découpage en mots, fonctions de chaînes, arithmétique, bases numériques, tableaux d’entiers, listes chaînées, tri et grilles, piles et interpréteurs. Les 82 compétences et les 76 exercices sont reliés à une leçon.

## Vérification

Commandes de vérification du projet (cette liste n'est pas un compte rendu
d'exécution du chantier de release) :

- `npm test` : tests unitaires du moteur, runner, sessions et auth.
- `npm run test:e2e` : boucle principale, leçons, préparation C (axe → exercice → fiche), simulation, bilan/révision et persistance du profil.
- `npm run build` : TypeScript + bundle Vite.
- Fichier de menu installé : `~/.local/share/applications/com.ft_next.training.desktop`.

## Partiel / prochaines étapes

- Calibrer la difficulté des exercices et des leçons avec les usages réels.
- Le moteur adaptatif est volontairement transparent et simple ; pas de ML opaque.
- La projection d'examen reste une estimation prudente, jamais une prédiction de note.
- Pas d'application mobile, OAuth 42, cloud sync, gamification ou LLM central pour l'instant.
- Terminer les validations de distribution et de mise à jour décrites dans
  `docs/RELEASES.md`, puis préparer une publication explicitement autorisée.

## Architecture retenue

Monolithe TypeScript local + PostgreSQL, avec Code Runner Podman séparé. Les écrans consomment tous le même état métier persistant.
