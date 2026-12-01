export type Platform = 'linux-x64' | 'win32-x64' | 'darwin-arm64';
/** Fingerprint scheme 1 (legacy: the implicit SERVICE_FILES list) or 2 (the release declares its serviceFiles). */
export type FingerprintScheme = 1 | 2;
export interface BundleFile {path: string; bytes: number; sha256: string; executable: boolean}
/** Only a scheme 2 bundle carries fingerprintScheme; legacy headers keep their exact historical shape. */
export interface BundleHeader {schema: 1; version: string; platform: Platform; fingerprintScheme?: 2; files: BundleFile[]}
export interface BundleStats {bytes: number; sha256: string; expandedBytes: number; entries: number}
export interface StagedBundle {version: string; platform: Platform; expandedBytes: number; entries: number}
export interface ApplicationTree {version: string; platform: Platform; fingerprintScheme?: FingerprintScheme}
export const BUNDLE_MAGIC: Buffer;
export const BUNDLE_LIMITS: Readonly<{header: number; files: number; file: number; expanded: number; compressed: number}>;
export const MANAGED_PATHS: readonly string[];
/** The compiled server bundle and the plain-MJS scripts it runs beside, shipped for both fingerprint schemes. */
export const COMPILED_RUNTIME_FILES: readonly string[];
/** Every legacy entry (in its historical order) plus the compiled runtime; scheme 2 keeps only the updater kernel, compiled runtime and runner assets. */
export function requiredApplicationFiles(platform: Platform, fingerprintScheme?: FingerprintScheme): string[];
/** Scheme of a release.json: absent means legacy (1); any other value, or a legacy release declaring serviceFiles, throws INCOMPATIBLE_RELEASE. */
export function releaseFingerprintScheme(release: unknown): FingerprintScheme;
/** Scheme 2 service files: a sorted, unique, bounded list of managed bundle paths; throws INVALID_SERVICE_FILES or a path error. */
export function declaredServiceFiles(release: unknown): string[];
export function assertCompleteUpdateTree(root: string, expected: ApplicationTree): Promise<void>;
export function assertVersion(version: unknown): asserts version is string;
export function assertPlatform(platform: unknown): asserts platform is Platform;
export function validateBundlePath(value: string): string;
export function assertDirectoryTree(directory: string): Promise<void>;
export function createUpdateBundle(options: {sourceRoot: string; destination: string; version: string; platform: Platform}): Promise<BundleStats>;
export function extractUpdateBundle(options: {archive: string; stageRoot: string; expected: {version: string; platform: Platform}}): Promise<StagedBundle>;
