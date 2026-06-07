// CLI command implementations. Lifecycle commands (start/stop/status/restart)
// manage the local daemon; everything else is a thin forwarder to the running
// daemon's HTTP API via request(). Each returns a CommandResult; main.ts owns
// printing + exit codes.

import { readFileSync } from 'fs';
import { request } from './api-client';
import { startDaemon, stopDaemon, statusDaemon } from './daemon';
import { CliError, ExitCode } from './errors';
import { DEFAULT_PORT } from '../defaults';

export interface CommandResult {
  /** Structured payload, printed as JSON to stdout. */
  data?: unknown;
  /** Human-readable line, printed to stderr. */
  message?: string;
}

type Flags = Record<string, string | boolean>;

function requireFlag(flags: Flags, key: string): string {
  const v = flags[key];
  if (typeof v !== 'string' || v.length === 0) {
    throw new CliError(`--${key} is required`, ExitCode.USAGE);
  }
  return v;
}

function requireId(positionals: string[], index: number): string {
  const v = positionals[index];
  if (!v) {
    throw new CliError('missing <id>', ExitCode.USAGE);
  }
  return v;
}

function resolvePort(flags: Flags): number {
  const raw = typeof flags.port === 'string' ? flags.port : process.env.PORT;
  return Number(raw) || DEFAULT_PORT;
}

// --------------------------------------------------------------------------
// Lifecycle (local — talk to the OS/runfile, not the API)
// --------------------------------------------------------------------------

export async function cmdStart(home: string, flags: Flags): Promise<CommandResult> {
  const { alreadyRunning, info } = await startDaemon(home, resolvePort(flags));
  return {
    data: info,
    message: alreadyRunning
      ? `Daemon already running (pid ${info.pid}, port ${info.port}).`
      : `Daemon started (pid ${info.pid}, port ${info.port}).`,
  };
}

export async function cmdStop(home: string): Promise<CommandResult> {
  const wasRunning = await stopDaemon(home);
  return { message: wasRunning ? 'Daemon stopped.' : 'Daemon was not running.' };
}

export function cmdStatus(home: string): CommandResult {
  const info = statusDaemon(home);
  if (!info) {
    return { data: { running: false }, message: 'Daemon is not running.' };
  }
  return {
    data: { running: true, ...info },
    message: `Daemon running (pid ${info.pid}, port ${info.port}, since ${info.startedAt}).`,
  };
}

export async function cmdRestart(home: string, flags: Flags): Promise<CommandResult> {
  await stopDaemon(home);
  return cmdStart(home, flags);
}

// --------------------------------------------------------------------------
// Forwarders (thin HTTP clients to the daemon)
// --------------------------------------------------------------------------

export async function cmdProjectCreate(home: string, flags: Flags): Promise<CommandResult> {
  const data = await request(home, '/agent/projects', {
    method: 'POST',
    body: { name: requireFlag(flags, 'name'), summary: requireFlag(flags, 'summary') },
  });
  return { data };
}

export async function cmdProjectResolve(home: string, flags: Flags): Promise<CommandResult> {
  const data = await request(home, '/agent/projects/resolve', {
    query: { name: requireFlag(flags, 'name') },
  });
  return { data };
}

export async function cmdStoryPlan(home: string, flags: Flags): Promise<CommandResult> {
  const data = await request(home, '/agent/stories:plan', {
    method: 'POST',
    body: await readJsonInput(flags),
  });
  return { data };
}

export async function cmdTaskNext(home: string, flags: Flags): Promise<CommandResult> {
  const data = await request(home, '/agent/tasks/next', {
    query: { projectId: requireFlag(flags, 'project') },
  });
  return { data };
}

export async function cmdTaskContext(home: string, positionals: string[]): Promise<CommandResult> {
  const id = requireId(positionals, 2);
  const data = await request(home, `/agent/tasks/${encodeURIComponent(id)}/context`);
  return { data };
}

export async function cmdTaskLifecycle(
  home: string,
  action: 'start' | 'complete' | 'block',
  positionals: string[],
  flags: Flags
): Promise<CommandResult> {
  const id = requireId(positionals, 2);
  const body = action === 'block' ? { reason: requireFlag(flags, 'reason') } : undefined;
  const data = await request(home, `/agent/tasks/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    body,
  });
  return { data };
}

async function readJsonInput(flags: Flags): Promise<unknown> {
  const raw =
    typeof flags.file === 'string' ? readFileSync(flags.file, 'utf8') : await Bun.stdin.text();
  if (!raw.trim()) {
    throw new CliError('no JSON input (use --file <path> or pipe JSON via stdin)', ExitCode.USAGE);
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new CliError(
      `invalid JSON input: ${e instanceof Error ? e.message : String(e)}`,
      ExitCode.USAGE
    );
  }
}
