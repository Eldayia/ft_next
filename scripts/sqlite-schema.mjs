// Schéma SQLite partagé par le serveur (src/server/db-local.ts) et la migration
// PostgreSQL (scripts/migrate-postgres.mjs). Mêmes tables et colonnes que
// l'ancien schéma PostgreSQL ; les dates sont des époques en millisecondes, les
// booléens des entiers 0/1 et les documents JSON du texte.
export const SCHEMA_VERSION = 1;

export const SCHEMA = `CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  must_change integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash text PRIMARY KEY,
  user_id text REFERENCES users(id),
  expires_at integer NOT NULL
);
CREATE TABLE IF NOT EXISTS learner_state (
  user_id text PRIMARY KEY REFERENCES users(id),
  version integer NOT NULL DEFAULT 1,
  data text NOT NULL,
  updated_at integer NOT NULL
);`;

export function schemaVersion(db) {
  return Number(db.prepare('PRAGMA user_version').get().user_version);
}

// Idempotent : CREATE TABLE IF NOT EXISTS + version de schéma, en une transaction.
export function applySchema(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(SCHEMA);
    db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
