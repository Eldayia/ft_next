import type {FingerprintScheme, Platform} from './update-bundle.mjs';
export type UpdatePhase = 'downloading' | 'verifying' | 'extracting' | 'staged' | 'draining' | 'switching' | 'checking' | 'committed' | 'rolled-back' | 'failed';
export interface PublicUpdateJob {id: string; targetVersion: string; phase: UpdatePhase; downloadedBytes?: number; totalBytes?: number; errorCode?: string}
/** Fingerprint scheme 1 file list. Never rename, extend or edit: old updaters pin it. */
export const SERVICE_FILES: readonly string[];
export const UPDATE_PHASES: readonly UpdatePhase[];
export function assertJobId(id: unknown): asserts id is string;
export function updatePaths(installRoot: string, jobId: string): {root: string; local: string; updates: string; directory: string; archivePath: string; stageRoot: string; backupRoot: string; journal: string; active: string; recovery: string; helperRoot: string; rescueNode: string};
/** Retries a rename refused with EPERM, EBUSY or EACCES within a bounded budget (default 30 attempts, at most 2.9 s of waiting), then rethrows the last error. Other codes never retry. */
export function renameWithRetry(renameFile: (source: string, destination: string) => Promise<void>, source: string, destination: string, options?: {attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<unknown>}): Promise<void>;
export function atomicJSON(file: string, value: unknown): Promise<void>;
export function acquireHelperLock(installRoot: string): Promise<() => Promise<void>>;
export function acquireInstallationProcessLock(installRoot: string, kind: 'supervisor' | 'updater'): Promise<() => Promise<void>>;
export function serviceFingerprint(root: string): Promise<string>;
/** Fingerprint scheme 2: same hash construction over the files the release declares (release.json serviceFiles). */
export function declaredServiceFingerprint(root: string, release: unknown): Promise<string>;
export function inspectInstallation(installRoot: string): Promise<{installation: {schema: 1; mode: 'installed' | 'portable'; platform: Platform; updaterProtocol: 1}; release: {version: string; platform: Platform; updaterProtocol: 1; stateCompatibility: 1; serviceFingerprint: string; fingerprintScheme: FingerprintScheme}}>;
export function createUpdateJob(options: {installRoot: string; version: string; platform: Platform}): Promise<{jobId: string; archivePath: string; stageRoot: string}>;
export function updateUpdateJob(installRoot: string, jobId: string, patch: {phase?: 'downloading' | 'verifying' | 'extracting'; downloadedBytes?: number; totalBytes?: number; errorCode?: string}): Promise<PublicUpdateJob>;
export function abandonUpdateJob(installRoot: string, jobId: string, errorCode?: string): Promise<void>;
export function stageUpdateJob(options: {installRoot: string; jobId: string}): Promise<void>;
export function readUpdateJob(installRoot: string, jobId: string): Promise<PublicUpdateJob>;
export function readActiveUpdateJob(installRoot: string): Promise<PublicUpdateJob | null>;
export function prepareUpdateHandoff(installRoot: string, jobId: string): Promise<{node: string; helper: string}>;
export function cancelUpdateHandoff(installRoot: string, jobId: string, errorCode?: string): Promise<void>;
export function recoverPendingUpdate(installRoot: string): Promise<PublicUpdateJob | null>;
export interface CheckedInstance {healthy: true; stop?: () => Promise<void>; release?: () => void}
export function applyStagedUpdate(options: {installRoot: string; jobId: string; startAndCheck?: (options: {installRoot: string; version: string; jobId: string}) => Promise<CheckedInstance>; checkpoint?: (event: 'old-renamed' | 'new-renamed', relativePath: string) => void | Promise<void>}): Promise<PublicUpdateJob>;
export function startUpdatedSupervisor(options: {installRoot: string; version: string; jobId: string}): Promise<CheckedInstance>;
