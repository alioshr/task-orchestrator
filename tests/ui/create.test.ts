import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { getFeature } from '../../src/repos/features';
import { getTask } from '../../src/repos/tasks';
import { Priority } from '../../src/domain/types';
import { createFeatureHandler, createTaskHandler } from '../../src/ui/create';

function seedProject() {
  const p = createProject({ name: `cr-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  return p.data;
}

function seedFeature(projectId: string) {
  const f = createFeature({ projectId, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  return f.data;
}

describe('createFeatureHandler (POST /ui/projects/:id/features)', () => {
  it('201 + persists the feature', () => {
    const p = seedProject();
    const res = createFeatureHandler(p.id, {
      name: 'Payments',
      summary: 'handle money',
      description: 'stripe etc',
      priority: 'HIGH',
    });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    if (res.body.success) {
      const feat = res.body.data as any;
      expect(feat.name).toBe('Payments');
      expect(feat.priority).toBe('HIGH');
      expect(feat.projectId).toBe(p.id);
      // Independently confirm persistence.
      const fetched = getFeature(feat.id);
      expect(fetched.success).toBe(true);
    }
  });

  it('defaults priority to MEDIUM when omitted', () => {
    const p = seedProject();
    const res = createFeatureHandler(p.id, { name: 'X', summary: 's' });
    expect(res.status).toBe(201);
    if (res.body.success) expect((res.body.data as any).priority).toBe('MEDIUM');
  });

  it('422 when projectId is blank', () => {
    expect(createFeatureHandler('  ', { name: 'X', summary: 's' }).status).toBe(422);
  });

  it('422 when the body is not a JSON object', () => {
    const p = seedProject();
    expect(createFeatureHandler(p.id, 42).status).toBe(422);
  });

  it('422 when name is missing/blank', () => {
    const p = seedProject();
    expect(createFeatureHandler(p.id, { summary: 's' }).status).toBe(422);
    expect(createFeatureHandler(p.id, { name: '  ', summary: 's' }).status).toBe(422);
  });

  it('422 when summary is missing/blank', () => {
    const p = seedProject();
    expect(createFeatureHandler(p.id, { name: 'X' }).status).toBe(422);
  });

  it('422 for an invalid priority', () => {
    const p = seedProject();
    expect(createFeatureHandler(p.id, { name: 'X', summary: 's', priority: 'URGENT' }).status).toBe(422);
  });

  it('422 when the project does not exist', () => {
    const res = createFeatureHandler('no-such-project', { name: 'X', summary: 's' });
    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
  });
});

describe('createTaskHandler (POST /ui/features/:id/tasks)', () => {
  it('201 + persists the task under the feature', () => {
    const p = seedProject();
    const f = seedFeature(p.id);
    const res = createTaskHandler(f.id, {
      title: 'Refund flow',
      summary: 'issue refunds',
      description: 'partial + full',
      priority: 'LOW',
      complexity: 4,
    });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    if (res.body.success) {
      const task = res.body.data as any;
      expect(task.title).toBe('Refund flow');
      expect(task.priority).toBe('LOW');
      expect(task.complexity).toBe(4);
      expect(task.featureId).toBe(f.id);
      const fetched = getTask(task.id);
      expect(fetched.success).toBe(true);
    }
  });

  it('defaults priority to MEDIUM and complexity to 1 when omitted', () => {
    const p = seedProject();
    const f = seedFeature(p.id);
    const res = createTaskHandler(f.id, { title: 'T', summary: 's' });
    expect(res.status).toBe(201);
    if (res.body.success) {
      expect((res.body.data as any).priority).toBe('MEDIUM');
      expect((res.body.data as any).complexity).toBe(1);
    }
  });

  it('422 when featureId is blank', () => {
    expect(createTaskHandler('   ', { title: 'T', summary: 's' }).status).toBe(422);
  });

  it('422 when the body is not a JSON object', () => {
    const p = seedProject();
    const f = seedFeature(p.id);
    expect(createTaskHandler(f.id, 'nope').status).toBe(422);
  });

  it('422 when title is missing/blank', () => {
    const p = seedProject();
    const f = seedFeature(p.id);
    expect(createTaskHandler(f.id, { summary: 's' }).status).toBe(422);
  });

  it('422 when summary is missing/blank', () => {
    const p = seedProject();
    const f = seedFeature(p.id);
    expect(createTaskHandler(f.id, { title: 'T' }).status).toBe(422);
  });

  it('404 when the feature does not exist', () => {
    const res = createTaskHandler('no-such-feature', { title: 'T', summary: 's' });
    expect(res.status).toBe(404);
  });

  it('422 for an out-of-range complexity', () => {
    const p = seedProject();
    const f = seedFeature(p.id);
    expect(createTaskHandler(f.id, { title: 'T', summary: 's', complexity: 99 }).status).toBe(422);
  });
});
