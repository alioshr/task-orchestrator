// Pure resolution of the application home directory — NO side effects (no
// mkdir, no env mutation, no legacy adoption). Used by boot/home.ts (which
// layers the side effects on top) and the CLI (which only needs the path, and
// must NOT trigger DB/legacy work just to locate the runfile).
//
// Delegates to storage-paths' resolver — THE single source of truth — so the
// server boot, the CLI runfile, and db/client all resolve the home identically
// (default, env override, AND tilde expansion). That is what makes the one
// global DB reachable from any CWD a structural guarantee, not a boot-ordering
// accident.

import { resolveOrchestratorHomePathFromEnv } from '../storage-paths';

export function resolveAppHome(
  env: Record<string, string | undefined> = process.env,
  osHome?: string
): string {
  return resolveOrchestratorHomePathFromEnv(
    { TASK_ORCHESTRATOR_HOME: env.TASK_ORCHESTRATOR_HOME, HOME: env.HOME },
    osHome
  );
}
