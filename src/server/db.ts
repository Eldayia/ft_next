import pg from 'pg';
import { readFileSync } from 'node:fs';
import path from 'node:path';
export const root = path.resolve(import.meta.dirname, '../..');
const config = JSON.parse(readFileSync(path.join(root, '.local/db.json'), 'utf8'));
const testDatabase = process.env.NEXT_TEST_DATABASE;
if (testDatabase !== undefined && !/^ft_next_test_[a-f0-9]{24}$/.test(testDatabase)) {
  throw new Error('NEXT_TEST_DATABASE doit être un nom aléatoire ft_next_test_ autorisé.');
}
export const pool = new pg.Pool({ host: '127.0.0.1', port: 54330, user: 'next', database: testDatabase ?? 'next', password: config.password, max: 5 });
export async function migrate() {
  await pool.query(`CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, username text UNIQUE NOT NULL, password_hash text NOT NULL, must_change boolean NOT NULL DEFAULT true);
    CREATE TABLE IF NOT EXISTS auth_sessions (token_hash text PRIMARY KEY, user_id text REFERENCES users(id), expires_at timestamptz NOT NULL);
    CREATE TABLE IF NOT EXISTS learner_state (user_id text PRIMARY KEY REFERENCES users(id), version integer NOT NULL DEFAULT 1, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());`);
}
