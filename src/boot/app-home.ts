// Pure resolution of the application home directory — NO side effects (no
// mkdir, no env mutation, no legacy adoption). Shared by boot/home.ts (which
// layers the side effects on top) and the CLI (which only needs the path, and
// must NOT trigger DB/legacy work just to locate the runfile).
//
// Honors a non-empty TASK_ORCHESTRATOR_HOME override (dev / tests / CI);
// otherwise the macOS Application Support location. Kept in lockstep with
// boot/home.ts so the CLI's runfile lands in the SAME home the server uses.

import { homedir } from 'os';
import { join } from 'path';

export function resolveAppHome(
  env: Record<string, string | undefined> = process.env,
  osHome?: string
): string {
  const configured = env.TASK_ORCHESTRATOR_HOME?.trim();
  if (configured) {
    return configured;
  }
  return join(
    osHome ?? homedir(),
    'Library',
    'Application Support',
    'Task Orchestrator'
  );
}
