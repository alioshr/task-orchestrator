import { describe, it, expect, beforeEach } from 'bun:test';
import { createProject } from '../repos/projects';
import { createFeature } from '../repos/features';
import { createTask } from '../repos/tasks';
import { addSection, getSections } from '../repos/sections';
import { execute } from '../repos/base';
import { EntityType, Priority } from '../domain/types';
import { updateEntitySections } from './sections';
import { useTestPipelines } from '../test-setup';

beforeEach(() => {
  execute('DELETE FROM sections', []);
  execute('DELETE FROM tasks', []);
  execute('DELETE FROM features', []);
  execute('DELETE FROM projects', []);
  useTestPipelines();
});

function mkTaskWithSections(): string {
  const p = createProject({ name: `sec-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  const f = createFeature({ projectId: p.data.id, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  const t = createTask({ featureId: f.data.id, title: 'T', summary: 's', priority: Priority.HIGH, complexity: 1 });
  if (!t.success) throw new Error('seed task');
  addSection({ entityType: EntityType.TASK, entityId: t.data.id, title: 'Implementation Plan', usageDescription: 'how', content: 'old plan' });
  addSection({ entityType: EntityType.TASK, entityId: t.data.id, title: 'Verification', usageDescription: 'how', content: 'old verify' });
  return t.data.id;
}

describe('updateEntitySections', () => {
  it('updates the content of matching sections by title, leaving others untouched', () => {
    const taskId = mkTaskWithSections();
    const res = updateEntitySections('task', taskId, { 'Implementation Plan': 'new plan' });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.updated).toEqual(['Implementation Plan']);

    const got = getSections(taskId, EntityType.TASK);
    if (!got.success) return;
    expect(got.data.find(s => s.title === 'Implementation Plan')?.content).toBe('new plan');
    expect(got.data.find(s => s.title === 'Verification')?.content).toBe('old verify');
  });

  it('records titles with no matching section as unknown (no error)', () => {
    const taskId = mkTaskWithSections();
    const res = updateEntitySections('task', taskId, { Nonexistent: 'x' });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.updated).toEqual([]);
    expect(res.data.unknown).toEqual(['Nonexistent']);
  });

  it('is a no-op (updated empty) when an empty map is given', () => {
    const taskId = mkTaskWithSections();
    const res = updateEntitySections('task', taskId, {});
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.updated).toEqual([]);
  });
});
