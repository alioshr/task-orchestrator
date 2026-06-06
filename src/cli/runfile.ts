// Singleton runfile: the daemon's identity (pid + port) persisted in the app
// home so the CLI (stop/status) and any other actor can find and reach the one
// running instance. Written by `start`, read by every other command, cleared by
// `stop` (and on stale-detection in daemon.ts).
//
// All functions take an explicit `home` (the resolved app home from
// boot/app-home) rather than reading env — keeps them pure and testable.

import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

export interface RunInfo {
  /** OS process id of the detached daemon. */
  pid: number;
  /** TCP port the daemon's HTTP server is listening on. */
  port: number;
  /** ISO timestamp of when the daemon was started. */
  startedAt: string;
}

const RUNFILE_NAME = 'orchestrator.run.json';

export function runfilePath(home: string): string {
  return join(home, RUNFILE_NAME);
}

/** Read the runfile, or null if it is absent or unparseable/corrupt. */
export function readRunfile(home: string): RunInfo | null {
  const path = runfilePath(home);
  if (!existsSync(path)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    if (
      typeof parsed?.pid === 'number' &&
      typeof parsed?.port === 'number' &&
      typeof parsed?.startedAt === 'string'
    ) {
      return { pid: parsed.pid, port: parsed.port, startedAt: parsed.startedAt };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeRunfile(home: string, info: RunInfo): void {
  writeFileSync(runfilePath(home), JSON.stringify(info, null, 2));
}

/** Remove the runfile. Idempotent — a missing file is not an error. */
export function clearRunfile(home: string): void {
  rmSync(runfilePath(home), { force: true });
}
