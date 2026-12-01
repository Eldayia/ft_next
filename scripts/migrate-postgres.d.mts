export type LegacyDatabaseStatus = 'fresh' | 'legacy' | 'sqlite';
export type SqliteStartStatus = LegacyDatabaseStatus | 'isolated' | 'bypassed' | 'migrated';
export interface MigrationReport {
  schema: 1; source: 'postgresql'; migratedAt: string; container: string; volume: string;
  counts: {users: number; sessions: number; learnerStates: number};
  bytes: {users: number; sessions: number; learnerStates: number};
  missingTables: string[]; node: string; sqlite: string; legacyConfig: 'renamed' | 'left-in-place';
}
export interface MigrationRunnerResult {status: number | null; stdout?: string; stderr?: string; error?: Error & {code?: string}}
export type MigrationRunner = (args: string[], options: {timeoutMs: number; maxBuffer?: number}) => MigrationRunnerResult;
export interface MigratePostgresOptions {
  installRoot?: string; env?: NodeJS.ProcessEnv; run?: MigrationRunner;
  log?: (line: string) => void;
  limits?: {dumpBytes?: number; timeoutMs?: number; readyTimeoutMs?: number; readyIntervalMs?: number};
  delay?: (ms: number) => Promise<void>;
}
export interface SqliteReadyResult {status: SqliteStartStatus; report?: MigrationReport}
export class MigrationError extends Error {code: string}
export const DATABASE_CONTAINER: 'ft-next-db';
export const DATABASE_VOLUME: 'ft-next-postgres';
export const OWNER_LABEL: 'app.ft_next';
export const LEGACY_CONFIG: 'db.json';
export const SQLITE_FILE: 'ft-next.db';
export const MIGRATION_MARKER: 'migrated-from-postgres.json';
export const BYPASS_ENV: 'FT_NEXT_SKIP_PG_MIGRATION';
export const DEFAULT_LIMITS: Readonly<{dumpBytes: number; timeoutMs: number; readyTimeoutMs: number; readyIntervalMs: number}>;
export const DUMP_QUERIES: Readonly<Record<'users' | 'auth_sessions' | 'learner_state', string>>;
export function defaultRun(env?: NodeJS.ProcessEnv): MigrationRunner;
export function legacyDatabaseStatus(installRoot?: string): LegacyDatabaseStatus;
export function migrationBypassed(env?: NodeJS.ProcessEnv): boolean;
export function sqliteStartStatus(options?: {installRoot?: string; env?: NodeJS.ProcessEnv}): SqliteStartStatus;
export function migratePostgres(options?: MigratePostgresOptions): Promise<MigrationReport>;
export function ensureSqliteReady(options?: MigratePostgresOptions): Promise<SqliteReadyResult>;
export function tightenLocalDirectory(directory: string): void;
export function activateNoClobber(temporary: string, target: string): boolean;
