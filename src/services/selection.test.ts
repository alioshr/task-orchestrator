import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import { initConfig, resetConfig } from '../config';
import { createProject } from '../repos/projects';
import { createFeature } from '../repos/features';
import { createTask } from '../repos/tasks';
import { execute } from '../repos/base';
import { Priority } from '../domain/types';
import { getNextTask } from './selection';
import { useTestPipelines } from '../test-setup';

beforeAll(() => {
  resetConfig();
  initConfig({
    version: '3.0',
    pipelines: {
      feature: ['NEW', 'ACTIVE', 'CLOSED'],
      task: ['NEW', 'ACTIVE', 'CLOSED'],
    },
  });
});

beforeEach(() => {
  execute('DELETE FROM entity_tags', []);
  execute('DELETE FROM sections', []);
  execute('DELETE FROM tasks', []);
  execute('DELETE FROM features', []);
  execute('DELETE FROM projects', []);
  useTestPipelines();
});

function seedProjectFeature() {
  const p = createProject({ name: 'P', summary: 's' });
  if (!p.success) throw new Error(p.error);
  const f = createFeature({
    projectId: p.data.id,
    name: 'F',
    summary: 's',
    priority: Priority.HIGH,
  });
  if (!f.success) throw new Error(f.error);
  return { projectId: p.data.id, featureId: f.data.id };
}

function mkTask(featureId: string, title: string, priority: Priority, complexity: number) {
  const t = createTask({ featureId, title, summary: 's', priority, complexity });
  if (!t.success) throw new Error(t.error);
  return t.data;
}

describe('getNextTask selection service', () => {
  it('returns highest-priority, lowest-complexity, unblocked NEW task', () => {
    const { projectId, featureId } = seedProjectFeature();
    mkTask(featureId, 'low', Priority.LOW, 1);
    mkTask(featureId, 'high-c5', Priority.HIGH, 5);
    const want = mkTask(featureId, 'high-c2', Priority.HIGH, 2);
    const blocked = mkTask(featureId, 'high-blocked', Priority.HIGH, 1);
    execute('UPDATE tasks SET blocked_by = \'["x"]\' WHERE id = ?', [blocked.id]);

    const res = getNextTask({ projectId });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).not.toBeNull();
    expect((res.data as any).id).toBe(want.id);
  });

  it('filters by featureId', () => {
    const { featureId } = seedProjectFeature();
    const want = mkTask(featureId, 'only', Priority.MEDIUM, 4);
    const res = getNextTask({ featureId });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect((res.data as any).id).toBe(want.id);
  });

  it('returns ok(null) when no matching NEW unblocked task', () => {
    const p = createProject({ name: 'Empty', summary: 's' });
    if (!p.success) throw new Error(p.error);
    const res = getNextTask({ projectId: p.data.id });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toBeNull();
  });

  it('filters by priority input (case-insensitive via toUpperCase)', () => {
    const { projectId, featureId } = seedProjectFeature();
    mkTask(featureId, 'high', Priority.HIGH, 3);
    const want = mkTask(featureId, 'medium', Priority.MEDIUM, 3);
    mkTask(featureId, 'low', Priority.LOW, 3);

    const res = getNextTask({ projectId, priority: 'medium' });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect((res.data as any).id).toBe(want.id);
    expect((res.data as any).priority).toBe('MEDIUM');
  });

  it('breaks priority/complexity ties by oldest created_at', () => {
    const { projectId, featureId } = seedProjectFeature();
    const older = mkTask(featureId, 'older', Priority.HIGH, 3);
    const newer = mkTask(featureId, 'newer', Priority.HIGH, 3);
    // Force `older` to have an earlier created_at than `newer` so the
    // ORDER BY created_at ASC tie-breaker is observable deterministically.
    execute("UPDATE tasks SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [older.id]);
    execute("UPDATE tasks SET created_at = '2030-01-01T00:00:00.000Z' WHERE id = ?", [newer.id]);

    const res = getNextTask({ projectId });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect((res.data as any).id).toBe(older.id);
  });
});
