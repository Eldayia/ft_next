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
- Application installée dans le menu des applications (com.ft_next.training.desktop).

## Contenu actuel

Exercices actifs : les 76 entrées du catalogue disposent désormais d’un énoncé, d’un starter, de tests visibles et cachés (vérifiés par la suite de tests), d’indices, d’une solution de référence et d’un harness exécutable.

Cartographie publique : 72/72 références de la banque communautaire recensée dans le rapport sont implémentées et activées dans le Content Registry.

Catalogue Ft_Next total actuel : 76 entrées actives (socle original, cartographie publique et exercice préparatoire malloc), avec 82 compétences suivies. Voir `docs/PUBLIC_COVERAGE.md`.

Leçons (21) : fondamentaux, nombres/putnbr, pointeurs, strings, argc/argv, parsing, mémoire ; pour les exercices d’examen de niveau 1 et 2 : sortie exacte, alphabet et chiffres, arité des arguments, transformation de caractères ; pour les niveaux 3 à 5 : bits, ensembles de caractères, découpage en mots, fonctions de chaînes, arithmétique, bases numériques, tableaux d’entiers, listes chaînées, tri et grilles, piles et interpréteurs. Les 82 compétences et les 76 exercices sont reliés à une leçon.

## Vérification

- `npm test` : tests unitaires du moteur, runner, sessions et auth.
- `npm run test:e2e` : boucle principale, leçons, préparation C (axe → exercice → fiche), simulation, bilan/révision et persistance du profil.
- `npm run build` : TypeScript + bundle Vite.
- Fichier de menu installé : `~/.local/share/applications/com.ft_next.training.desktop`.

## Partiel / prochaines étapes

- Calibrer la difficulté des exercices et des leçons avec les usages réels.
- Le moteur adaptatif est volontairement transparent et simple ; pas de ML opaque.
- La projection d'examen reste une estimation prudente, jamais une prédiction de note.
- Pas d'application mobile, OAuth 42, cloud sync, gamification ou LLM central pour l'instant.

## Architecture retenue

Monolithe TypeScript local + PostgreSQL, avec Code Runner Podman séparé. Les écrans consomment tous le même état métier persistant.
