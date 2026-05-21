import { test, expect } from 'bun:test';
import { existsSync } from 'fs';
import { join } from 'path';
import { getActiveDbPath, transaction } from '../src/db/client';
import { createProject } from '../src/repos/projects';

// The test preload (the bun:test preload, wired via bunfig.toml) sets
// TASK_ORCHESTRATOR_HOME to a fresh temp dir BEFORE any test file —
// and therefore before the BE's db/client module loads and opens the DB.
// These assertions prove that ordering held end-to-end.

test('BE opens its DB under the preloaded temp home', () => {
  const home = process.env.TASK_ORCHESTRATOR_HOME;
  expect(home).toBeTruthy();
  // getActiveDbPath() is the path the BE actually opened at module load.
  // If the env was not set first, this would point at ~/.task-orchestrator instead.
  expect(getActiveDbPath().startsWith(home!)).toBe(true);
});

test('createProject inside a transaction succeeds and writes the real DB file under temp home', () => {
  const home = process.env.TASK_ORCHESTRATOR_HOME!;

  // createProject catches and returns err(...) — it never throws — so assert on
  // its result directly. toMatchObject surfaces the error code/message if this
  // regresses, and a truthy data.id proves a row was actually written.
  const result = transaction(() => createProject({ name: 'Seam', summary: 's' }));
  expect(result).toMatchObject({ success: true });
  if (result.success) expect(result.data.id).toBeTruthy();

  // Secondary sanity check only: the DB file lives under the preloaded temp home.
  expect(existsSync(join(home, 'tasks.db'))).toBe(true);
});
