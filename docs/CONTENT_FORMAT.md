# Format du contenu

Les contenus ne sont pas hardcodés dans les composants React.

Un Exercise porte notamment : id, titre, statement, prototype, starter, difficulté, temps Normal/Hard, skills, prerequisites, fichiers attendus, fonctions autorisées, tests visibles/cachés, provenance, licence, pertinence examen et version.

Une Lesson porte : id, titre, skillIds, prerequisites, résumé, exerciseId et sections.

Chaque section peut définir du code, une explication par ligne et des étapes d'exécution mentale.

Les contenus actuels sont originaux Ft_Next sous CC0-1.0. Toute future importation communautaire doit conserver provenance et licence. Une ressource communautaire ne doit jamais être étiquetée officielle.

## Champs optionnels de la banque d'examens

Sur un `TestCase` : `stdin` (entrée standard du programme), `exitCode` (code de retour attendu), `stderr` (`'empty'`, `'any'` ou le texte exact attendu), `compare` (`'exact'` par défaut, ou `'sorted-lines'` pour comparer les lignes sans tenir compte de l'ordre). Le runner les prend en charge ; sans eux le comportement reste celui des exercices classiques.

Sur un `Exercise` :
- `exam` : liste de placements `{track, level, pool}` avec `track` parmi `piscine`, `rank02`, `rank03`, `rank04`, `fundamentals` et `pool` `current` ou `legacy`. Il est renseigné depuis `content/exam-placements.ts` (table explicite, jamais déduite de `difficulty`) et depuis les packs. Les exercices `rank03` et `rank04` sont exclus du pool de simulation `next-training-v2`.
- `kind` : `function` ou `program`, déduit de `prototype.includes('main(')` si absent.
- `linkFlags`, `defines` : options de compilation facultatives (liste blanche côté runner : `-lm` et `-Wl,--wrap=` sur `malloc`, `free`, `read`, `calloc`, `realloc` ; defines `NOM=valeur` alphanumériques). Le runner refuse aussi tout symbole global défini par `user.o` qui porte un nom de la libc (hors fonctions du prototype de l'exercice), voir `docs/RUNNER_SECURITY.md`.

Les `id` et `expectedFiles` doivent respecter `^[a-z0-9_]{1,64}(\.c)?$`.

Un pack (`content/packs/*.ts`) exporte un `ContentPack` : `{specs, exercises, placements, lessons, lessonSkillLinks}`. `specs` complète la banque publique (compétence `exam.<id>`), `placements` associe un id d'exercice à ses placements, `lessonSkillLinks` associe l'id d'une leçon existante aux compétences à ajouter à ses `skillIds`. Les packs sont enregistrés dans `content/packs/index.ts`.
