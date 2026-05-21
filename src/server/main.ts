#!/usr/bin/env bun
// Runtime launcher.
//
// Startup has a load-bearing two-phase seam:
//   1. Import ../boot/home first. It sets TASK_ORCHESTRATOR_HOME and imports no
//      BE code.
//   2. Only after that side effect completes, dynamically import runtime.ts.
//      runtime.ts imports the BE modules that open the SQLite DB at module load.
//
// This file intentionally has no static BE-dependent imports. A sentinel check
// is useful only before the dynamic import; it cannot protect static imports in
// this same module because ESM evaluates all dependencies before the module
// body runs.

import '../boot/home';

if (process.env.__TO_HOME_READY !== '1') {
  console.error(
    '[task-orchestrator] FATAL: boot/home did not run before server runtime import'
  );
  process.exit(1);
}

const { startServer } = await import('./runtime');
startServer();
