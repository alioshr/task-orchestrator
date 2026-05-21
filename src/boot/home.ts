// Phase 1 of the two-phase seam contract (design plan, Resolved Decision 6).
//
// This is a side-effect module: importing it resolves the application home
// directory and sets process.env.TASK_ORCHESTRATOR_HOME. It MUST be the very
// first import in any runtime entrypoint (e.g. src/server/main.ts), BEFORE any
// @allpepper/task-orchestrator import — the BE's db/client opens the SQLite DB
// at module-load time from TASK_ORCHESTRATOR_HOME, so the env has to be set
// first.
//
// This module is intentionally PURE: it does NOT import the BE. That keeps the
// env-ordering side effect import-safe and impossible to accidentally invert.
// Phase 2 (runMigrations + initConfig) is a separate, later concern owned by
// the runtime entrypoint (Task 1.5), not this module.
//
// macOS only. No CLI, no options (YAGNI).

import { copyFileSync, existsSync, mkdirSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

function resolveAppHome(): string {
  // Honor an explicitly configured, non-empty TASK_ORCHESTRATOR_HOME (dev /
  // tests / CI override). Whitespace-only counts as unset — this mirrors the
  // BE's own normalize() in storage-paths.ts so phase 1 and phase 2 agree on
  // what "configured" means.
  const configured = process.env.TASK_ORCHESTRATOR_HOME?.trim();
  if (configured) {
    return configured;
  }
  return join(homedir(), 'Library', 'Application Support', 'Task Orchestrator');
}

// Non-destructive, idempotent legacy adoption: if the new home has no
// tasks.db but a legacy ~/.task-orchestrator/tasks.db exists, COPY it (plus
// its WAL/SHM sidecars). The original is never moved or deleted.
function adoptLegacyDatabase(home: string): void {
  const targetDb = join(home, 'tasks.db');
  if (existsSync(targetDb)) {
    return;
  }

  const legacyDir = join(homedir(), '.task-orchestrator');
  const legacyDb = join(legacyDir, 'tasks.db');
  if (!existsSync(legacyDb)) {
    return;
  }

  // Best-effort and fail-fast: the legacy files are only ever READ (never
  // moved, deleted, or mutated), so a partial failure leaves the user's data
  // intact and re-running is safe. Copy the WAL/SHM sidecars BEFORE tasks.db so
  // that if a sidecar copy throws, the target tasks.db is never created and the
  // existsSync(targetDb) idempotency guard above stays accurate on a retry.
  for (const sidecar of ['tasks.db-wal', 'tasks.db-shm']) {
    const legacySidecar = join(legacyDir, sidecar);
    if (existsSync(legacySidecar)) {
      copyFileSync(legacySidecar, join(home, sidecar));
    }
  }
  copyFileSync(legacyDb, targetDb);

  console.log(
    `[task-orchestrator] Adopted legacy database from ${legacyDb} into ${home} (original left untouched).`
  );
}

const home = resolveAppHome();
mkdirSync(home, { recursive: true });
adoptLegacyDatabase(home);
process.env.TASK_ORCHESTRATOR_HOME = home;

// Sentinel for the runtime entrypoint's import-order assertion: set LAST, after
// TASK_ORCHESTRATOR_HOME, so main.ts can prove this side-effect module actually
// ran before any BE import (an import sorter can't fake a side effect). Only
// main.ts asserts it; the bun:test preload does not require it.
process.env.__TO_HOME_READY = '1';
