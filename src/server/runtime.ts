// Runtime server startup after boot/home has set TASK_ORCHESTRATOR_HOME.
//
// This module is imported dynamically by main.ts, never statically from the
// launcher. That sequencing is load-bearing: the BE opens its SQLite DB at
// module-load time, so every BE import must happen only after boot/home has run.

import { runMigrations } from '../db/migrate';
import { initConfig } from '../config';
import { ensureDefaultTemplates } from '../compose/ensure-defaults';
import { DEFAULT_PORT } from '../defaults';
import { createServer } from './http';

export function startServer(): void {
  try {
    runMigrations();
    initConfig();
  } catch (err) {
    console.error(
      '[task-orchestrator] FATAL: startup phase 2 (migrate/initConfig) failed: ' +
        err
    );
    process.exit(1);
  }

  const ensured = ensureDefaultTemplates();
  if (!ensured.success) {
    console.error(
      `[task-orchestrator] FATAL: could not ensure default templates: ${ensured.error}`
    );
    process.exit(1);
  }

  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createServer(port);

  console.error(`[task-orchestrator] listening on ${server.url}`);
}
