import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { EntityType, Priority } from '../../src/domain/types';
import { addSection, getSections } from '../../src/repos/sections';
import { editTaskHandler, editFeatureHandler } from '../../src/ui/edit';

function seedTask() {
  const p = createProject({ name: `ed-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  const f = createFeature({ projectId: p.data.id, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  const t = createTask({ featureId: f.data.id, title: 'Old', summary: 'old', priority: Priority.LOW, complexity: 1 });
  if (!t.success) throw new Error('seed task');
  return t.data;
}

function seedFeature() {
  const p = createProject({ name: `edf-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  const f = createFeature({ projectId: p.data.id, name: 'Old F', summary: 'old', priority: Priority.LOW });
  if (!f.success) throw new Error('seed feature');
  return f.data;
}

describe('editTaskHandler (PATCH /ui/tasks/:id mapping)', () => {
  it('200 + applies the edited fields', () => {
    const t = seedTask();
    const res = editTaskHandler(t.id, {
      title: 'New',
      summary: 'new summary',
      priority: 'HIGH',
      complexity: 5,
      version: t.version,
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    if (res.body.success) {
      const task = (res.body.data as any).entity;
      expect(task.title).toBe('New');
      expect(task.priority).toBe('HIGH');
      expect(task.complexity).toBe(5);
    }
  });

  it('updates section bodies by title (task)', () => {
    const t = seedTask();
    addSection({ entityType: EntityType.TASK, entityId: t.id, title: 'Implementation Plan', usageDescription: 'how', content: 'old' });
    const res = editTaskHandler(t.id, { version: t.version, sections: { 'Implementation Plan': 'new body' } });
    expect(res.status).toBe(200);
    if (res.body.success) {
      expect((res.body.data as any).sections.updated).toEqual(['Implementation Plan']);
    }
    const got = getSections(t.id, EntityType.TASK);
    if (got.success) expect(got.data.find(s => s.title === 'Implementation Plan')?.content).toBe('new body');
  });

  it('edits fields and sections together in one PATCH (task)', () => {
    const t = seedTask();
    addSection({ entityType: EntityType.TASK, entityId: t.id, title: 'Verification', usageDescription: 'how', content: 'old' });
    const res = editTaskHandler(t.id, { version: t.version, title: 'Renamed', sections: { Verification: 'run bun test' } });
    expect(res.status).toBe(200);
    if (res.body.success) {
      expect((res.body.data as any).entity.title).toBe('Renamed');
      expect((res.body.data as any).sections.updated).toEqual(['Verification']);
    }
  });

  it('422 when the body is not a JSON object', () => {
    const t = seedTask();
    expect(editTaskHandler(t.id, 42).status).toBe(422);
  });

  it('422 when version is missing', () => {
    const t = seedTask();
    expect(editTaskHandler(t.id, { title: 'x' }).status).toBe(422);
  });

  it('422 when no editable field is supplied', () => {
    const t = seedTask();
    expect(editTaskHandler(t.id, { version: t.version }).status).toBe(422);
  });

  it('422 for an invalid priority', () => {
    const t = seedTask();
    expect(editTaskHandler(t.id, { priority: 'URGENT', version: t.version }).status).toBe(422);
  });

  it('422 for out-of-range complexity', () => {
    const t = seedTask();
    const res = editTaskHandler(t.id, { complexity: 99, version: t.version });
    expect(res.status).toBe(422);
    if (!res.body.success) expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('409 on a stale version', () => {
    const t = seedTask();
    const res = editTaskHandler(t.id, { title: 'x', version: t.version + 99 });
    expect(res.status).toBe(409);
    if (!res.body.success) expect(res.body.code).toBe('CONFLICT');
  });

  it('404 for an unknown id', () => {
    expect(
      editTaskHandler('ffffffffffffffffffffffffffffffff', { title: 'x', version: 1 }).status
    ).toBe(404);
  });
});

describe('editFeatureHandler (PATCH /ui/features/:id mapping)', () => {
  it('200 + applies edited feature fields (name/priority)', () => {
    const f = seedFeature();
    const res = editFeatureHandler(f.id, { name: 'New F', priority: 'HIGH', version: f.version });
    expect(res.status).toBe(200);
    if (res.body.success) {
      const feature = (res.body.data as any).entity;
      expect(feature.name).toBe('New F');
      expect(feature.priority).toBe('HIGH');
    }
  });

  it('updates feature section bodies by title', () => {
    const f = seedFeature();
    addSection({ entityType: EntityType.FEATURE, entityId: f.id, title: 'Problem', usageDescription: 'why', content: 'old' });
    const res = editFeatureHandler(f.id, { version: f.version, sections: { Problem: 'clearer problem' } });
    expect(res.status).toBe(200);
    if (res.body.success) expect((res.body.data as any).sections.updated).toEqual(['Problem']);
    const got = getSections(f.id, EntityType.FEATURE);
    if (got.success) expect(got.data.find(s => s.title === 'Problem')?.content).toBe('clearer problem');
  });

  it('422 when neither fields nor sections are supplied', () => {
    const f = seedFeature();
    expect(editFeatureHandler(f.id, { version: f.version }).status).toBe(422);
  });
});
