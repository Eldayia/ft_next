export interface PodmanTarget {connection?: string; argsPrefix: string[]; machine?: string}
export interface PodmanProbeResult {status: number | null; stdout: string; stderr?: string; error?: Error}
export function validateWindowsMachineConnection(machine: unknown, connection: unknown, options?: {allowStopped?: boolean; uid?: number; platform?: string}): PodmanTarget;
export function resolvePodmanTarget(options?: {platform?: string; env?: NodeJS.ProcessEnv; run?: (args: string[], timeoutMs?: number) => PodmanProbeResult; probeUID?: (machineName: string) => number}): PodmanTarget;
export function podmanArgs(args: string[], env?: NodeJS.ProcessEnv, platform?: string): string[];
export function usesPodmanMachine(platform?: string): boolean;
