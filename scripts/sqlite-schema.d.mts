import type {DatabaseSync} from 'node:sqlite';
export const SCHEMA_VERSION: number;
export const SCHEMA: string;
export function schemaVersion(db: DatabaseSync): number;
export function applySchema(db: DatabaseSync): void;
