export function assertPackagingTarget(platform: string, arch: string): void;
export function makeReleaseManifest(
  version: string,
  nodeVersion: string,
  nodeArchiveSha256: string,
): {
  name: string;
  version: string;
  platform: 'linux-x64';
  node: string;
  nodeArchiveSha256: string;
};
export function stageApplication(repo: string, stage: string): Promise<void>;
