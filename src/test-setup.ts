import { runMigrations } from './db/migrate';
import { initConfig, resetConfig } from './config';
import { execute } from './repos/base';

runMigrations();
initConfig();

const DEFAULT_PIPELINES = {
  feature: ['NEW', 'ACTIVE', 'CLOSED'],
  task: ['NEW', 'ACTIVE', 'CLOSED'],
};

/**
 * Reset the pipeline config to a known state for a single test.
 *
 * The pipeline is BOTH a process-global in-memory singleton AND a DB-locked row
 * (`_pipeline_config`) that survives `DELETE FROM tasks/...`. bun runs test files
 * in one shared process and interleaves them, so a file that sets a non-default
 * pipeline (e.g. status-validator's 5-state) can otherwise bleed into a
 * 3-state-expecting test once any data exists and the lock activates.
 *
 * Call this in a `beforeEach`: it clears the lock and re-initializes the config
 * synchronously, so each (synchronous) test body sees exactly the pipeline it
 * asked for regardless of run order.
 */
export function useTestPipelines(
  pipelines: { feature: string[]; task: string[] } = DEFAULT_PIPELINES
): void {
  execute('DELETE FROM _pipeline_config', []);
  resetConfig();
  initConfig({ version: '3.0', pipelines });
}
