# Ft_Next — repères de travail

## Identité et compatibilité
- Marque du projet : **Ft_Next**.
- Ne pas renommer les identifiants persistants de services/volumes Podman ni les anciens chemins d’installation sans migration explicite.
- Ne pas déplacer ou renommer la racine du projet sans demande : les services locaux l’étiquettent avec son chemin.

## Installation et exécution
- Dépendances déjà présentes : `npm install`.
- Avec Podman : `npx tsx scripts/services.ts`. Le script crée `.local/db.json` (secret), démarre PostgreSQL sur `127.0.0.1:54330` et construit l’image du runner. Ne pas supprimer les données Podman.
- `npm run dev` lance uniquement le serveur TSX ; `npm run build` vérifie TypeScript puis écrit l’interface dans `dist/` ; `npm start` sert le build.
- Port serveur : `FT_NEXT_PORT`, puis `NEXT_PORT`, puis `4318`. Vite proxy `/api` vers la même cible.

## Règles produit et tests
- Tous les exercices sont accessibles dans les modes Libre, Normal et Hard, sans prérequis. Les suggestions d’exercices préparatoires sont facultatives.
- Avant de toucher au runner, lire `docs/RUNNER_SECURITY.md`. Avant de modifier le contenu pédagogique, lire `docs/CONTENT_FORMAT.md`.
- Tests : `npm test`; ciblé : `npx tsx --test tests/<nom>.test.ts`; E2E : `npm run test:e2e`; ensemble : `npm run test:all`.
- `tests/test-server.ts` requiert `.local/db.json` et PostgreSQL accessible sur le port `54330`. Il crée une base `ft_next_test_*` aléatoire et la supprime à la fermeture. Les E2E utilisent Chromium ; `NEXT_E2E_BROWSER` peut préciser son exécutable.
