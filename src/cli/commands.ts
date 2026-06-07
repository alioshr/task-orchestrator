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

function requireIntFlag(flags: Flags, key: string): number {
  const n = Number(requireFlag(flags, key));
  if (!Number.isInteger(n)) {
    throw new CliError(`--${key} must be an integer`, ExitCode.USAGE);
  }
  return n;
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

// --------------------------------------------------------------------------
// Human-surface forwarders (the /ui/* board + CRUD that non-TS frontends and
// scripts shell out to). Reads print JSON; mutations take a version flag, or a
// JSON body via --file/stdin for the structured edit/create payloads.
// --------------------------------------------------------------------------

export async function cmdProjectList(home: string): Promise<CommandResult> {
  return { data: await request(home, '/ui/projects') };
}

export async function cmdBoard(home: string, positionals: string[]): Promise<CommandResult> {
  const projectId = requireId(positionals, 1);
  return { data: await request(home, `/ui/projects/${encodeURIComponent(projectId)}/board`) };
}

export async function cmdShow(
  home: string,
  kind: 'task' | 'feature',
  positionals: string[]
): Promise<CommandResult> {
  const id = requireId(positionals, 2);
  return { data: await request(home, `/ui/${kind}s/${encodeURIComponent(id)}`) };
}

export async function cmdMove(
  home: string,
  kind: 'task' | 'feature',
  positionals: string[],
  flags: Flags
): Promise<CommandResult> {
  const id = requireId(positionals, 2);
  const targetStatus = positionals[3];
  if (!targetStatus) {
    throw new CliError('missing <status>', ExitCode.USAGE);
  }
  const data = await request(home, `/ui/${kind}s/${encodeURIComponent(id)}/moveTo`, {
    method: 'POST',
    body: { targetStatus, version: requireIntFlag(flags, 'version') },
  });
  return { data };
}

export async function cmdRevert(
  home: string,
  kind: 'task' | 'feature',
  positionals: string[],
  flags: Flags
): Promise<CommandResult> {
  const id = requireId(positionals, 2);
  const data = await request(home, `/ui/${kind}s/${encodeURIComponent(id)}/revert`, {
    method: 'POST',
    body: { version: requireIntFlag(flags, 'version') },
  });
  return { data };
}

export async function cmdEdit(
  home: string,
  kind: 'task' | 'feature',
  positionals: string[],
  flags: Flags
): Promise<CommandResult> {
  const id = requireId(positionals, 2);
  const data = await request(home, `/ui/${kind}s/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: await readJsonInput(flags),
  });
  return { data };
}

export async function cmdCreate(
  home: string,
  kind: 'task' | 'feature',
  positionals: string[],
  flags: Flags
): Promise<CommandResult> {
  const parentId = requireId(positionals, 2);
  const path =
    kind === 'task'
      ? `/ui/features/${encodeURIComponent(parentId)}/tasks`
      : `/ui/projects/${encodeURIComponent(parentId)}/features`;
  const data = await request(home, path, { method: 'POST', body: await readJsonInput(flags) });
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
