# Architecture

Ft_Next reste un **monolithe modulaire TypeScript**. Le seul composant volontairement séparé est le runner de code C.

## Flux principal

```text
UI
→ API locale
→ Session/Learning Engine
→ PostgreSQL
→ recommandation suivante
```

Une tentative de code passe en plus par :

```text
API → CodeRunner → Podman → cc/tests → Run
```

Les pages Maintenant, Apprendre, Simuler et Progrès ne recalculent jamais leur propre vérité. Elles utilisent toutes le même LearnerState.

PostgreSQL et l'API écoutent uniquement sur localhost. Le runner n'a aucun credential de base de données.

## IDE externe

Le mode IDE (voir `docs/EXTERNAL_IDE.md`) ajoute deux modules serveur sans dépendance à la base :

- `src/server/workspace.ts` : chemins, confinement, lecture/écriture strictes, marqueur `.ft_next.json`, table de conflit, fichiers bonus, nettoyage prudent.
- `src/server/editor-launch.ts` : préréglages d'éditeurs, détection du terminal, `editor.json`, `spawn` sans shell et limite de débit. Tout est injectable.

`Attempt.workspace` (`{mode:'ide'|'app', since}`) est stocké avec la tentative, donc transactionnel avec le brouillon. Les routes `/attempts/:id/workspace*` lisent ou écrivent le disque dans la transaction `mutate` ; `GET …/workspace` passe par `peekAttempt` (simple SELECT) et n'est pas une mutation pour `lifecycle`. La synchronisation est pilotée par le client : aucun watcher n'écrit en base. En mode IDE, `/draft` répond 409 `IDE_MODE`, `/run` relit le disque et ignore `body.code`, `/finish` synchronise d'abord.
