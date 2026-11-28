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
