import path from 'node:path';

export const DEV_SAMPLE_FILENAME = 'dev-anonym.sqlite';

export type StartupDbDecision = { kind: 'open'; file: string } | { kind: 'prompt' };

export function isDevSampleFile(file: string): boolean {
  return path.basename(file).toLowerCase() === DEV_SAMPLE_FILENAME;
}

export function resolveStartupDbDecision(opts: {
  isPackaged: boolean;
  envDb?: string;
  devSamplePath: string;
  lastDbPath: string | null;
  lastDbExists: (file: string) => boolean;
}): StartupDbDecision {
  const envDb = opts.envDb?.trim();
  if (envDb) return { kind: 'open', file: path.resolve(envDb) };
  if (!opts.isPackaged) return { kind: 'open', file: path.resolve(opts.devSamplePath) };
  if (opts.lastDbPath) {
    const resolvedLast = path.resolve(opts.lastDbPath);
    if (opts.lastDbExists(resolvedLast)) return { kind: 'open', file: resolvedLast };
  }
  return { kind: 'prompt' };
}
