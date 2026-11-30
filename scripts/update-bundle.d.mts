export type Platform = 'linux-x64' | 'win32-x64' | 'darwin-arm64';
export interface BundleFile {path: string; bytes: number; sha256: string; executable: boolean}
export interface BundleHeader {schema: 1; version: string; platform: Platform; files: BundleFile[]}
export interface BundleStats {bytes: number; sha256: string; expandedBytes: number; entries: number}
export interface StagedBundle {version: string; platform: Platform; expandedBytes: number; entries: number}
export const BUNDLE_MAGIC: Buffer;
export const BUNDLE_LIMITS: Readonly<{header: number; files: number; file: number; expanded: number; compressed: number}>;
export const MANAGED_PATHS: readonly string[];
export function requiredApplicationFiles(platform: Platform): string[];
export function assertCompleteUpdateTree(root: string, expected: {version: string; platform: Platform}): Promise<void>;
export function assertVersion(version: unknown): asserts version is string;
export function assertPlatform(platform: unknown): asserts platform is Platform;
export function validateBundlePath(value: string): string;
export function assertDirectoryTree(directory: string): Promise<void>;
export function createUpdateBundle(options: {sourceRoot: string; destination: string; version: string; platform: Platform}): Promise<BundleStats>;
export function extractUpdateBundle(options: {archive: string; stageRoot: string; expected: {version: string; platform: Platform}}): Promise<StagedBundle>;
