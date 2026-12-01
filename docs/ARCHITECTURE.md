# Architecture

Ft_Next reste un **monolithe modulaire TypeScript**. Le seul composant volontairement séparé est le runner de code C.

## Flux principal

```text
UI
→ API locale
→ Session/Learning Engine
→ SQLite (.local/ft-next.db)
→ recommandation suivante
```

Une tentative de code passe en plus par :

```text
API → CodeRunner → Podman → cc/tests → Run
```

Les pages Maintenant, Apprendre, Simuler et Progrès ne recalculent jamais leur propre vérité. Elles utilisent toutes le même LearnerState.

## Stockage local

La base est un fichier SQLite embarqué (`.local/ft-next.db`, module `node:sqlite`), ouvert par `src/server/db-local.ts` : écritures sérialisées sous `BEGIN IMMEDIATE` dans une file unique, lectures sur une connexion séparée en lecture seule (WAL), fichier 0600 dans un dossier 0700. Le schéma (`scripts/sqlite-schema.mjs`) reprend exactement les anciennes tables PostgreSQL (`users`, `auth_sessions`, `learner_state`) et est versionné par `PRAGMA user_version`. `src/server/db.ts` (pool `pg`) n'est plus importé par le serveur mais reste présent : l'empreinte legacy des mises à jour (`SERVICE_FILES`) l'exige, comme `tsx` et `pg`.

Le démarrage passe par `scripts/runtime-services.mjs` : préparation SQLite d'une racine fraîche (aucun Podman) ou migration unique d'une racine héritée (`.local/db.json`, voir `scripts/migrate-postgres.mjs`). Les releases exécutent directement le bundle compilé `dist/server/index.js` ; en sources, `npm run dev` lance le même serveur via tsx.

## Runner à la demande

Le runner est initialisé paresseusement à la première compilation (`ensureRunner` dans `src/server/runner.ts`) : sonde Podman, construction de `localhost/ft-next-runner:1` si la référence `.local/runner-image` est absente ou si `scripts/Containerfile.runner` est plus récent. Sans Podman, l'application démarre et tout l'usage hors compilation fonctionne ; une compilation répond 503 `RUNNER_UNAVAILABLE` et la tentative ne reçoit ni Run ni Evidence ni maîtrise.

L'API n'écoute que sur `127.0.0.1` ; la base est un simple fichier local. Le runner n'a aucun accès à la base.

## Éditeur de code

- `src/ui/code-editor.tsx` : composant React. Il charge `src/ui/code-editor/setup.ts` par import dynamique et affiche une zone de texte de repli si ce chargement échoue (Tab et Ctrl+Entrée restent disponibles).
- `src/ui/code-editor/setup.ts` : extensions CodeMirror 6 (langage `cpp`, tabulations, recherche, historique, en-tête 42, Mod-Enter). Les modes Vim (`vim.ts`) et Emacs (`emacs.ts`) sont chargés à la demande.
- `src/ui/code-editor/policy.ts` : `editorFeatures(mode, prefs)` désactive la fermeture automatique et la complétion en Hard et en simulation.
- `src/ui/code-editor/header42.ts` : génération et mise à jour de l'en-tête 42, sans dépendance au DOM.
- `src/ui/editor-prefs.ts` : préférences stockées dans `localStorage` (clé `ft-next:editor`), lecture défensive et abonnement par `useSyncExternalStore`.

Les réglages de l'éditeur restent dans le navigateur : ils ne sont jamais envoyés à l'API.

## IDE externe

Le mode IDE (voir `docs/EXTERNAL_IDE.md`) ajoute deux modules serveur sans dépendance à la base :

- `src/server/workspace.ts` : chemins, confinement, lecture/écriture strictes, marqueur `.ft_next.json`, table de conflit, fichiers bonus, nettoyage prudent.
- `src/server/editor-launch.ts` : préréglages d'éditeurs, détection du terminal, `editor.json`, `spawn` sans shell et limite de débit. Tout est injectable.

`Attempt.workspace` (`{mode:'ide'|'app', since}`) est stocké avec la tentative, donc transactionnel avec le brouillon. Les routes `/attempts/:id/workspace*` lisent ou écrivent le disque dans la transaction `mutate` (verrou SQLite `BEGIN IMMEDIATE`) ; `GET …/workspace` passe par `peekAttempt` (simple SELECT) et n'est pas une mutation pour `lifecycle`. La synchronisation est pilotée par le client : aucun watcher n'écrit en base. En mode IDE, `/draft` répond 409 `IDE_MODE`, `/run` relit le disque et ignore `body.code`, `/finish` synchronise d'abord.
