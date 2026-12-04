# Ft_Next — repères de travail

## Identité et compatibilité
- Marque du projet : **Ft_Next**.
- Ne pas renommer les identifiants persistants (base `.local/ft-next.db`, image `localhost/ft-next-runner:1`, conteneur `ft-next-db`, volume `ft-next-postgres`, étiquette `app.ft_next`) ni les anciens chemins d'installation sans migration explicite.
- Ne pas déplacer ou renommer la racine du projet sans demande : les services locaux l'étiquettent avec son chemin.
- `tsx`, `esbuild` et `pg` restent des dépendances réelles, inutilisées à l'exécution du serveur compilé : l'empreinte legacy des services (`SERVICE_FILES` dans `scripts/update-core.mjs`, dont `scripts/services.ts`, `scripts/seccomp-runner.json` et `src/server/db.ts`) et les anciens updaters les exigent. Ne pas les supprimer.

## Installation et exécution
- Dépendances déjà présentes : `npm install`. Sources : Node >= 26.0.0 imposé par `.npmrc` (`engine-strict=true`).
- `npm run services` (`scripts/runtime-services.mjs`) prépare `.local/ft-next.db` (SQLite via `node:sqlite`) : aucun Podman ni PostgreSQL sur une racine fraîche. L'image du runner est préparée paresseusement à la première compilation (`src/server/runner.ts`), jamais au démarrage.
- Racine héritée (`.local/db.json`) : migration unique PostgreSQL→SQLite au démarrage (`scripts/migrate-postgres.mjs`). Podman peut être requis une fois (démarrage de `ft-next-db`) ; conteneur et volume `ft-next-postgres` préservés, jamais supprimés ; `db.json` devient `db.json.migrated` après succès. `FT_NEXT_SKIP_PG_MIGRATION=1` = contournement explicite (base SQLite vide, historique hérité ignoré). Après migration, la base vivante est SQLite : sauvegarder `.local/`.
- `npm run dev` lance uniquement le serveur TSX ; `npm run build` vérifie TypeScript puis écrit l'interface dans `dist/` et compile `dist/server/index.js` ; `npm start` lance `runtime-services` puis `dist/server/index.js`. Les releases exécutent ce bundle directement.
- Port serveur : `FT_NEXT_PORT`, puis `NEXT_PORT`, puis `4318`. Vite proxy `/api` vers la même cible.

## Règles produit et tests
- Tous les exercices sont accessibles dans les modes Libre, Normal et Hard, sans prérequis. Les suggestions d'exercices préparatoires sont facultatives.
- Avant de toucher au runner, lire `docs/RUNNER_SECURITY.md` (seccomp = profil par défaut maintenu de Podman ; `scripts/seccomp-runner.json` est conservé tel quel pour l'empreinte mais n'est plus passé au runner). Avant de modifier le contenu pédagogique, lire `docs/CONTENT_FORMAT.md`.
- Tests : `npm test` (suite complète `tests/*.test.ts`, runner réel inclus) ; portable sans Podman/PostgreSQL ni vrai `.local/` : `npm run test:unit` ; runner réel : `npm run test:services` (Podman) ; ciblé : `npx tsx --test tests/<nom>.test.ts` ; E2E : `npm run test:e2e` (Chromium ; scénarios de compilation : Podman) ; ensemble : `npm run test:all`.
- `tests/test-server.ts` démarre chaque serveur avec une base SQLite jetable (`FT_NEXT_DB_PATH`) dans un dossier temporaire : pas de PostgreSQL ni de `db.json`, jamais le vrai `.local/`. Les E2E utilisent Chromium ; `NEXT_E2E_BROWSER` peut préciser son exécutable.
