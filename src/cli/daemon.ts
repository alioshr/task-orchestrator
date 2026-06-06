// Daemon lifecycle for the singleton orchestrator server.
//
// Model (decided): no eager/boot launch — an actor (human, agent, or GUI)
// triggers `start` imperatively, and everyone else attaches to that one
// instance via the runfile. `start` spawns the server DETACHED by re-execing
// THIS binary with the hidden `__serve` subcommand, so it stays correct both
// under `bun run` and as a compiled single binary (no dependency on src/ paths
// or a separately-installed bun).

import { readRunfile, writeRunfile, clearRunfile, type RunInfo } from './runfile';

/**
 * Is `pid` a live process? `process.kill(pid, 0)` sends no signal, it only
 * probes: ESRCH → dead, EPERM → alive but not ours (still counts as alive).
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/**
 * The running daemon's info, or null. A runfile whose pid is dead is treated as
 * STALE: cleared and reported as not-running, so a crashed daemon never blocks
 * a fresh `start`.
 */
export function getDaemon(home: string): RunInfo | null {
  const info = readRunfile(home);
  if (!info) {
    return null;
  }
  if (!isProcessAlive(info.pid)) {
    clearRunfile(home);
    return null;
  }
  return info;
}

/**
 * argv to re-exec this CLI with the hidden `__serve` subcommand.
 *
 * Compiled single-binary: execPath is the binary and Bun.main is a VIRTUAL
 * embedded path (`/$bunfs/...`, or `B:\~BUN\...` on Windows) that must NOT be
 * passed — re-exec the binary alone and its embedded entry runs.
 * Dev (`bun run main.ts`): execPath is the bun runtime and Bun.main is the real
 * script path, which must be forwarded so bun knows what to run.
 *
 * Pure (takes execPath/main) so it is unit-testable for both modes.
 */
export function serveArgsFor(execPath: string, main: string): string[] {
  const compiled = main.startsWith('/$bunfs/') || main.includes('~BUN');
  return compiled ? [execPath, '__serve'] : [execPath, main, '__serve'];
}

async function waitForHealth(port: number, timeoutMs = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) {
        return true;
      }
    } catch {
      // not up yet
    }
    await Bun.sleep(100);
  }
  return false;
}

export interface StartResult {
  alreadyRunning: boolean;
  info: RunInfo;
}

/**
 * Idempotent singleton start. If a healthy daemon is already running, returns
 * it untouched. Otherwise spawns one detached, waits for /healthz, records the
 * runfile, and returns it.
 */
export async function startDaemon(home: string, port: number): Promise<StartResult> {
  const existing = getDaemon(home);
  if (existing) {
    return { alreadyRunning: true, info: existing };
  }

  const proc = Bun.spawn(serveArgsFor(process.execPath, Bun.main), {
    env: { ...process.env, TASK_ORCHESTRATOR_HOME: home, PORT: String(port) },
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
  });
  // Detach: let the parent (the CLI) exit without waiting on the daemon.
  proc.unref();

  const healthy = await waitForHealth(port);
  if (!healthy) {
    try {
      proc.kill();
    } catch {
      // best effort
    }
    throw new Error(`daemon did not become healthy on port ${port} in time`);
  }

  const info: RunInfo = {
    pid: proc.pid,
    port,
    startedAt: new Date().toISOString(),
  };
  writeRunfile(home, info);
  return { alreadyRunning: false, info };
}

/** Stop the running daemon. Returns false if none was running. */
export async function stopDaemon(home: string): Promise<boolean> {
  const info = getDaemon(home);
  if (!info) {
    clearRunfile(home);
    return false;
  }
  try {
    process.kill(info.pid);
  } catch {
    // already gone
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && isProcessAlive(info.pid)) {
    await Bun.sleep(50);
  }
  clearRunfile(home);
  return true;
}

export function statusDaemon(home: string): RunInfo | null {
  return getDaemon(home);
}
