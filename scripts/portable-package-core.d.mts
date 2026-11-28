export function assertPackagingTarget(platform: string, arch: string): void;
export function makeReleaseManifest(
  version: string,
  nodeVersion: string,
  nodeArchiveSha256: string,
  platform?: 'linux-x64' | 'win32-x64',
): {
  name: string;
  version: string;
  platform: 'linux-x64' | 'win32-x64';
  node: string;
  nodeArchiveSha256: string;
};
export function stageApplication(repo: string, stage: string): Promise<void>;
export function assertNoSymlinks(root: string): Promise<void>;
export function removeDependencyBins(stage: string): Promise<void>;
export function assertCompleteStage(stage: string): Promise<void>;
export function hashFile(file: string): Promise<string>;
export function prepareReleaseStage(options: {
  stage: string; version: string; platform: 'linux-x64' | 'win32-x64';
  nodeVersion: string; nodeArchiveSha256: string;
}): Promise<string>;
export function emitReleaseArtifacts(options: {
  stage: string; work: string; out: string; version: string;
  platform: 'linux-x64' | 'win32-x64'; nodeVersion: string; serviceFingerprint: string;
  portableFilename: string; buildPortable: (destination: string) => Promise<unknown>;
}): Promise<{
  schema: 1; version: string; platform: 'linux-x64' | 'win32-x64';
  nodeVersion: string; serviceFingerprint: string;
  artifact: {
    platform: 'linux-x64' | 'win32-x64'; filename: string; format: 'ftnext-gzip-v1';
    bytes: number; sha256: string; expandedBytes: number; entries: number; nodeVersion: string;
  };
  portable: { filename: string; bytes: number; sha256: string };
}>;
