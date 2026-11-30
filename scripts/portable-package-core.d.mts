export type PortablePlatform = 'linux-x64' | 'win32-x64' | 'darwin-arm64';
export const PORTABLE_PLATFORMS: readonly PortablePlatform[];
export function posixPlatform(platform: PortablePlatform): boolean;
export function portableExtension(platform: PortablePlatform): 'tar.gz' | 'zip';
export function assertPackagingTarget(platform: string, arch: string): void;
export function makeReleaseManifest(
  version: string,
  nodeVersion: string,
  nodeArchiveSha256: string,
  platform?: PortablePlatform,
): {
  name: string;
  version: string;
  platform: PortablePlatform;
  node: string;
  nodeArchiveSha256: string;
};
export function stageApplication(repo: string, stage: string): Promise<void>;
export function assertNoSymlinks(root: string): Promise<void>;
export function removeDependencyBins(stage: string): Promise<void>;
export function assertCompleteStage(stage: string): Promise<void>;
export function hashFile(file: string): Promise<string>;
export function prepareReleaseStage(options: {
  stage: string; version: string; platform: PortablePlatform;
  nodeVersion: string; nodeArchiveSha256: string;
}): Promise<string>;
export function emitReleaseArtifacts(options: {
  stage: string; work: string; out: string; version: string;
  platform: PortablePlatform; nodeVersion: string; serviceFingerprint: string;
  portableFilename: string; buildPortable: (destination: string) => Promise<unknown>;
}): Promise<{
  schema: 1; version: string; platform: PortablePlatform;
  nodeVersion: string; serviceFingerprint: string;
  artifact: {
    platform: PortablePlatform; filename: string; format: 'ftnext-gzip-v1';
    bytes: number; sha256: string; expandedBytes: number; entries: number; nodeVersion: string;
  };
  portable: { filename: string; bytes: number; sha256: string };
}>;
