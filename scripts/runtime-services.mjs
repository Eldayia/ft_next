// Préparation du stockage local au démarrage, sans Podman.
//
// Contrairement à l'ancien scripts/services.ts, ce script ne démarre JAMAIS
// PostgreSQL et ne construit JAMAIS l'image du runner : l'image est préparée
// paresseusement par src/server/runner.ts à la première compilation, et une
// machine sans Podman n'empêche plus l'application de démarrer.
//
// La préparation SQLite (racine fraîche) comme la migration legacy
// (installation PostgreSQL existante) vivent dans scripts/migrate-postgres.mjs
// (MJS pur, helpers injectables) : ensureSqliteReady est son point d'entrée
// documenté pour ce script. Une racine fraîche n'invoque jamais Podman ; la
// migration legacy seule peut démarrer l'ancienne base, et un échec est
// bloquant : aucune donnée n'est jamais écrasée en silence.
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {ensureSqliteReady, tightenLocalDirectory} from './migrate-postgres.mjs';

const root = path.resolve(import.meta.dirname, '..');

mkdirSync(path.join(root, '.local'), {recursive: true, mode: 0o700});
// Un .local hérité d'une installation plus ancienne peut être plus permissif :
// mkdirSync n'applique son mode qu'à la création, un dossier préexistant nous
// appartenant est donc resserré ici aussi, pas seulement à la création.
tightenLocalDirectory(path.join(root, '.local'));
try {
  // 'fresh' / 'isolated' / 'sqlite' : aucun appel Podman ; 'legacy' :
  // migration sécurisée (seule habilitée à démarrer l'ancienne base) ;
  // 'bypassed' : base vide explicitement assumée.
  await ensureSqliteReady({installRoot: root});
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error));
  process.exit(1);
}

console.log('Services Ft_Next prêts.');
