#!/usr/bin/env node
// Migration unique PostgreSQL -> SQLite : lit l'historique de l'ancien conteneur
// ft-next-db et l'importe dans .local/ft-next.db, activée sans écrasement
// possible (lien dur : EEXIST si la cible apparaît entre-temps). Le conteneur et
// son volume ft-next-postgres sont préservés (jamais supprimés ni reconstruits) ;
// le secret .local/db.json, fichier régulier seul, est conservé par renommage en
// db.json.migrated et resserré à 0600, après réussite seulement. Aucun effet à
// l'import : podman/psql, l'environnement, les journaux et les limites sont
// injectables pour les tests (fixtures, faux podman).
import {spawnSync} from 'node:child_process';
import {chmodSync, closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {podmanArgs} from './podman-target.mjs';
import {applySchema} from './sqlite-schema.mjs';

// Noms de ressources persistants (voir scripts/services.ts) : jamais renommés.
export const DATABASE_CONTAINER = 'ft-next-db';
export const DATABASE_VOLUME = 'ft-next-postgres';
export const OWNER_LABEL = 'app.ft_next';
export const LEGACY_CONFIG = 'db.json';
export const SQLITE_FILE = 'ft-next.db';
export const MIGRATION_MARKER = 'migrated-from-postgres.json';
export const BYPASS_ENV = 'FT_NEXT_SKIP_PG_MIGRATION';
const POSTGRES_USER = 'next';
const POSTGRES_DB = 'next';
export const DEFAULT_LIMITS = Object.freeze({dumpBytes: 256 * 1024 * 1024, timeoutMs: 60_000, readyTimeoutMs: 30_000, readyIntervalMs: 500});
const TABLES = ['users', 'auth_sessions', 'learner_state'];

// Lectures psql -At : un seul document JSON par table (json_agg, '[]' si vide).
// Les dates sortent en millisecondes entières ; le JSONB reste imbriqué.
export const DUMP_QUERIES = Object.freeze({
  users: `SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT id, username, must_change FROM users ORDER BY id) t`,
  auth_sessions: `SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT token_hash, user_id, floor(extract(epoch FROM expires_at) * 1000)::bigint AS expires_at_ms FROM auth_sessions ORDER BY token_hash) t`,
  learner_state: `SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT user_id, version, jsonb_typeof(data) AS data_type, data, floor(extract(epoch FROM updated_at) * 1000)::bigint AS updated_at_ms FROM learner_state ORDER BY user_id) t`,
});

export class MigrationError extends Error {
  constructor(code, message) { super(`${code}: ${message}`); this.name = 'MigrationError'; this.code = code; }
}
const fail = (code, message) => new MigrationError(code, message);
const summarize = text => String(text ?? '').trim().split('\n')[0].slice(0, 200);
const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value, max = 256) => typeof value === 'string' && value.length > 0 && value.length <= max && !value.includes('\0');
const isEpoch = value => Number.isSafeInteger(value) && value >= 0;
const samePath = (first, second) => { try { return realpathSync(first) === realpathSync(second); } catch { return false; } };
const defaultRoot = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const defaultRun = env => (args, {timeoutMs = DEFAULT_LIMITS.timeoutMs, maxBuffer} = {}) =>
  spawnSync('podman', podmanArgs(args, env), {encoding: 'utf8', timeout: timeoutMs, maxBuffer, windowsHide: true});

// 'legacy' : configuration PostgreSQL sans base SQLite -> migration requise.
// Dès que ft-next.db existe, SQLite est la source de vérité.
export function legacyDatabaseStatus(installRoot) {
  const local = path.join(path.resolve(installRoot ?? defaultRoot()), '.local');
  if (existsSync(path.join(local, SQLITE_FILE))) return 'sqlite';
  return existsSync(path.join(local, LEGACY_CONFIG)) ? 'legacy' : 'fresh';
}
export const migrationBypassed = (env = process.env) => env[BYPASS_ENV] === '1';
// Statut de démarrage : 'isolated' (FT_NEXT_DB_PATH explicite), 'fresh', 'sqlite',
// 'legacy' (refus) ou 'bypassed' (FT_NEXT_SKIP_PG_MIGRATION=1, base vide assumée).
export function sqliteStartStatus({installRoot, env = process.env} = {}) {
  if (env.FT_NEXT_DB_PATH) return 'isolated';
  const status = legacyDatabaseStatus(installRoot);
  return status === 'legacy' && migrationBypassed(env) ? 'bypassed' : status;
}
// Point d'entrée de scripts/runtime-services.mjs : migre si nécessaire, refuse sinon.
export async function ensureSqliteReady(options = {}) {
  const status = sqliteStartStatus(options);
  if (status !== 'legacy') return {status};
  return {status: 'migrated', report: await migratePostgres(options)};
}

function podman(run, limit, args) {
  const result = run(args, {timeoutMs: limit.timeoutMs});
  if (result.error || result.status !== 0)
    throw fail('PODMAN_FAILED', `podman ${args.slice(0, 2).join(' ')} : ${summarize(result.error?.message ?? result.stderr)}`);
  return String(result.stdout ?? '');
}
function assertOwner(owner, installRoot, env) {
  if (!owner || owner === installRoot || samePath(owner, installRoot)) return;
  if (env.FT_NEXT_MIGRATE_OWNER_FROM && path.resolve(env.FT_NEXT_MIGRATE_OWNER_FROM) === owner) return;
  throw fail('CONTAINER_OWNER_MISMATCH', `Le conteneur ${DATABASE_CONTAINER} appartient à une autre installation (${owner}). Définis FT_NEXT_MIGRATE_OWNER_FROM avec son chemin exact pour autoriser la lecture, ou ${BYPASS_ENV}=1 pour démarrer avec une base vide.`);
}
async function waitReady(run, limit, delay) {
  const deadline = Date.now() + limit.readyTimeoutMs;
  for (;;) {
    const probe = run(['exec', DATABASE_CONTAINER, 'pg_isready', '-U', POSTGRES_USER, '-d', POSTGRES_DB], {timeoutMs: limit.timeoutMs});
    if (!probe.error && probe.status === 0) return;
    if (Date.now() >= deadline)
      throw fail('POSTGRES_NOT_READY', `PostgreSQL ne répond pas dans le conteneur ${DATABASE_CONTAINER} ; migration annulée sans perte.`);
    await delay(limit.readyIntervalMs);
  }
}
// Jamais de mot de passe sur la ligne de commande : psql passe par la socket
// locale du conteneur. Une table absente (42P01) = aucun historique à lire.
function dumpTable(run, limit, table) {
  const result = run(['exec', DATABASE_CONTAINER, 'psql', '-U', POSTGRES_USER, '-d', POSTGRES_DB, '-At', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-c', DUMP_QUERIES[table]],
    {timeoutMs: limit.timeoutMs, maxBuffer: limit.dumpBytes + 1});
  if (result.error) {
    if (result.error.code === 'ENOBUFS') throw fail('DUMP_TOO_LARGE', `La table ${table} dépasse la limite de ${limit.dumpBytes} octets.`);
    throw fail('DUMP_FAILED', `Lecture de ${table} impossible : ${summarize(result.error.message)}`);
  }
  if (result.status !== 0) {
    if (/\b42P01\b/.test(result.stderr ?? '')) return {rows: [], bytes: 0, missing: true};
    throw fail('DUMP_FAILED', `Lecture de ${table} impossible : ${summarize(result.stderr)}`);
  }
  const text = String(result.stdout ?? '');
  if (Buffer.byteLength(text) > limit.dumpBytes) throw fail('DUMP_TOO_LARGE', `La table ${table} dépasse la limite de ${limit.dumpBytes} octets.`);
  let rows;
  try { rows = JSON.parse(text.trim() || '[]'); } catch { throw fail('DUMP_INVALID', `La table ${table} n'a pas renvoyé un JSON lisible.`); }
  if (!Array.isArray(rows)) throw fail('DUMP_INVALID', `La table ${table} n'a pas renvoyé une liste JSON.`);
  return {rows, bytes: Buffer.byteLength(text), missing: false};
}
function fsyncFile(file) {
  const fd = openSync(file, 'r+');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function syncDirectory(directory) {
  if (process.platform === 'win32') return;
  try { const fd = openSync(directory, 'r'); try { fsyncSync(fd); } finally { closeSync(fd); } } catch {}
}
function writeJSON(file, value) {
  const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try { writeFileSync(fd, JSON.stringify(value) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temporary, file);
}

// Dossier de stockage préexistant : mkdirSync n'applique son mode qu'à la
// création, et une installation plus ancienne a pu laisser .local plus
// permissif. Resserré à 0700 quand il nous appartient ; jamais à travers un
// lien symbolique, jamais pour le dossier d'un autre utilisateur (l'ouverture
// de la base refusera de toute façon un dossier non privé).
export function tightenLocalDirectory(directory) {
  if (process.platform === 'win32') return; // ni uid ni bits POSIX sur Windows
  let stat;
  try { stat = lstatSync(directory); } catch { return; }
  if (stat.isDirectory() && stat.uid === (process.geteuid?.() ?? process.getuid())) chmodSync(directory, 0o700);
}

// Activation atomique sans écrasement : un lien dur échoue par EEXIST si la
// cible existe déjà, là où rename l'écraserait silencieusement. Renvoie false
// si la cible préexiste (jamais touchée ; le temporaire reste à nettoyer par
// l'appelant), true une fois la cible activée puis le temporaire retiré
// (même inode, donc mêmes droits 0600). Aucun repli rename : sur un système de
// fichiers sans liens durs (FAT, certains partages réseau), la migration est
// refusée explicitement sans perte — une garantie de non-écrasement ne peut
// pas être affaiblie ; EEXIST signifie SQLITE_ALREADY_PRESENT, jamais un
// écrasement.
export function activateNoClobber(temporary, target) {
  try {
    linkSync(temporary, target);
  } catch (error) {
    if (error?.code === 'EEXIST') return false;
    throw fail('SQLITE_LINK_UNSUPPORTED', `Activation par lien dur indisponible sur ce système de fichiers (${summarize(error?.message ?? error?.code ?? 'lien dur refusé')}) : migration annulée sans perte, la base existante et les données héritées sont préservées.`);
  }
  // Le lien est déjà actif : pire cas d'un retrait impossible, un temporaire
  // oublié, jamais une migration réussie annulée après coup.
  try { unlinkSync(temporary); } catch {}
  return true;
}

// Base temporaire neuve, import en une transaction, contrôles d'intégrité.
function importDump(file, dumps) {
  closeSync(openSync(file, 'wx', 0o600));
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys=ON');
    applySchema(db);
    const sqlite = String(db.prepare('SELECT sqlite_version() AS v').get().v);
    db.exec('BEGIN IMMEDIATE');
    const insertUser = db.prepare('INSERT INTO users(id,username,password_hash,must_change) VALUES(?,?,?,?)');
    for (const row of dumps.users.rows) {
      if (!isRecord(row) || !isText(row.id) || !isText(row.username) || typeof row.must_change !== 'boolean')
        throw fail('DUMP_ROW_INVALID', `users : ligne invalide ou incomplète.`);
      insertUser.run(row.id, row.username, '', row.must_change ? 1 : 0);
    }
    const insertSession = db.prepare('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)');
    for (const row of dumps.auth_sessions.rows) {
      if (!isRecord(row) || !isText(row.token_hash) || !(row.user_id === null || isText(row.user_id)) || !isEpoch(row.expires_at_ms))
        throw fail('DUMP_ROW_INVALID', `auth_sessions : ligne invalide ou horodatage illisible.`);
      insertSession.run(row.token_hash, row.user_id, row.expires_at_ms);
    }
    const insertState = db.prepare('INSERT INTO learner_state(user_id,version,data,updated_at) VALUES(?,?,?,?)');
    for (const row of dumps.learner_state.rows) {
      if (!isRecord(row) || !isText(row.user_id) || !isEpoch(row.version) || row.data_type !== 'object' || !isRecord(row.data) || !isEpoch(row.updated_at_ms))
        throw fail('DUMP_ROW_INVALID', `learner_state : profil ${isRecord(row) ? String(row.user_id) : '?'} sans objet JSON ou horodatage illisible.`);
      insertState.run(row.user_id, row.version, JSON.stringify(row.data), row.updated_at_ms);
    }
    db.exec('COMMIT');
    const integrity = db.prepare('PRAGMA integrity_check').get();
    if (integrity?.integrity_check !== 'ok') throw fail('SQLITE_INTEGRITY', 'La base migrée ne passe pas le contrôle d’intégrité.');
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw fail('SQLITE_FOREIGN_KEYS', 'La base migrée contient des références orphelines.');
    return {
      counts: {users: dumps.users.rows.length, sessions: dumps.auth_sessions.rows.length, learnerStates: dumps.learner_state.rows.length},
      bytes: {users: dumps.users.bytes, sessions: dumps.auth_sessions.bytes, learnerStates: dumps.learner_state.bytes},
      missingTables: TABLES.filter(table => dumps[table].missing), sqlite,
    };
  } finally { db.close(); }
}

export async function migratePostgres(options = {}) {
  const {installRoot = defaultRoot(), env = process.env, log = console.log, limits = {}} = options;
  const run = options.run ?? defaultRun(env);
  const delay = options.delay ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const limit = {...DEFAULT_LIMITS, ...limits};
  const install = path.resolve(installRoot), local = path.join(install, '.local');
  const legacy = path.join(local, LEGACY_CONFIG), retained = legacy + '.migrated';
  const target = path.join(local, SQLITE_FILE), marker = path.join(local, MIGRATION_MARKER);
  let legacyStat;
  try { legacyStat = lstatSync(legacy); }
  catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    throw fail('LEGACY_CONFIG_MISSING', `Aucun fichier .local/${LEGACY_CONFIG} à migrer.`);
  }
  // Le secret n'est jamais suivi à travers un lien symbolique : seul un db.json
  // régulier est migré, et il restera régulier après son renommage.
  if (!legacyStat.isFile())
    throw fail('LEGACY_CONFIG_INVALID', `.local/${LEGACY_CONFIG} n'est pas un fichier régulier (lien symbolique ?) : migration refusée sans perte.`);
  if (existsSync(target)) throw fail('SQLITE_ALREADY_PRESENT', `.local/${SQLITE_FILE} existe déjà : l'historique SQLite prime, rien à migrer.`);
  if (existsSync(retained)) throw fail('LEGACY_BACKUP_EXISTS', `.local/${LEGACY_CONFIG}.migrated existe déjà : renomme-le avant de relancer la migration.`);
  mkdirSync(local, {recursive: true, mode: 0o700});
  tightenLocalDirectory(local); // un .local hérité plus permissif est resserré

  // 1. Le conteneur existant seulement : jamais de build du runner, jamais de suppression.
  const present = run(['container', 'exists', DATABASE_CONTAINER], {timeoutMs: limit.timeoutMs});
  if (present.error || present.status !== 0)
    throw fail('LEGACY_POSTGRES_UNAVAILABLE', `Le conteneur ${DATABASE_CONTAINER} est introuvable : l'historique PostgreSQL n'a pas pu être lu. Lance Podman puis relance la migration, ou définis ${BYPASS_ENV}=1 pour accepter de démarrer avec une base vide.`);
  const owner = podman(run, limit, ['inspect', '--format', `{{index .Config.Labels "${OWNER_LABEL}"}}`, DATABASE_CONTAINER]).trim();
  assertOwner(owner, install, env);
  const startedHere = podman(run, limit, ['inspect', '--format', '{{.State.Running}}', DATABASE_CONTAINER]).trim() !== 'true';
  if (startedHere) podman(run, limit, ['start', DATABASE_CONTAINER]);

  const temporary = `${target}.migrating-${randomBytes(8).toString('hex')}`;
  try {
    await waitReady(run, limit, delay);
    const dumps = {};
    for (const table of TABLES) dumps[table] = dumpTable(run, limit, table);
    const imported = importDump(temporary, dumps);
    // 2. Activation atomique sans écrasement (lien dur : EEXIST si la base est
    // apparue entre-temps, là où rename l'aurait écrasée), puis seuls le
    // marqueur et le renommage du secret restent.
    fsyncFile(temporary);
    if (!activateNoClobber(temporary, target))
      throw fail('SQLITE_ALREADY_PRESENT', `.local/${SQLITE_FILE} est apparu pendant la migration ; rien n'a été remplacé.`);
    syncDirectory(local);
    const report = {schema: 1, source: 'postgresql', migratedAt: new Date().toISOString(), container: DATABASE_CONTAINER, volume: DATABASE_VOLUME,
      ...imported, node: process.version, legacyConfig: 'renamed'};
    try { renameSync(legacy, retained); }
    catch (error) { report.legacyConfig = 'left-in-place'; log(`Avertissement : ${LEGACY_CONFIG} n'a pas pu être renommé (${summarize(error.message)}).`); }
    // Secret conservé : régulier par construction (vérifié avant migration) et
    // explicitement resserré à 0600, quels que soient ses droits d'origine ;
    // jamais chmodé à travers un lien symbolique.
    if (report.legacyConfig === 'renamed') {
      try {
        if (!lstatSync(retained).isFile()) throw new Error('lien symbolique ou dossier inattendu');
        chmodSync(retained, 0o600);
      } catch (error) { log(`Avertissement : ${LEGACY_CONFIG}.migrated n'a pas pu être resserré à 0600 (${summarize(error.message)}).`); }
    }
    try { writeJSON(marker, report); }
    catch (error) { log(`Avertissement : ${MIGRATION_MARKER} n'a pas pu être écrit (${summarize(error.message)}).`); }
    log(`Migration PostgreSQL -> SQLite : ${imported.counts.users} utilisateur(s), ${imported.counts.sessions} session(s), ${imported.counts.learnerStates} profil(s).`);
    return report;
  } catch (error) {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(temporary + suffix, {force: true});
    throw error;
  } finally {
    // Laisser le conteneur dans son état initial ; il n'est jamais supprimé.
    if (startedHere) run(['stop', '-t', '10', DATABASE_CONTAINER], {timeoutMs: limit.timeoutMs});
  }
}

// Exécution directe : node scripts/migrate-postgres.mjs (aucun effet à l'import).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureSqliteReady({log: console.log}).then(result => {
    if (result.status === 'bypassed') console.log(`${BYPASS_ENV}=1 : migration contournée, la base SQLite démarre vide.`);
    else if (result.status !== 'migrated') console.log(`Aucune migration nécessaire (${result.status}).`);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
