import { describe, it, expect } from 'bun:test';
import { join } from 'path';
import { resolveAppHome } from './app-home';

describe('resolveAppHome', () => {
  it('honors a non-empty TASK_ORCHESTRATOR_HOME override', () => {
    expect(resolveAppHome({ TASK_ORCHESTRATOR_HOME: '/custom/home' }, '/Users/x')).toBe(
      '/custom/home'
    );
  });

  it('treats a whitespace-only override as unset', () => {
    expect(resolveAppHome({ TASK_ORCHESTRATOR_HOME: '   ' }, '/Users/x')).toBe(
      join('/Users/x', 'Library', 'Application Support', 'Task Orchestrator')
    );
  });

  it('defaults to the macOS Application Support location', () => {
    expect(resolveAppHome({}, '/Users/x')).toBe(
      join('/Users/x', 'Library', 'Application Support', 'Task Orchestrator')
    );
  });
});
