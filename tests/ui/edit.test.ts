import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { Priority } from '../../src/domain/types';
import { editTaskHandler } from '../../src/ui/edit';

function seedTask() {
  const p = createProject({ name: `ed-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  const f = createFeature({ projectId: p.data.id, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  const t = createTask({ featureId: f.data.id, title: 'Old', summary: 'old', priority: Priority.LOW, complexity: 1 });
  if (!t.success) throw new Error('seed task');
  return t.data;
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
      const task = res.body.data as any;
      expect(task.title).toBe('New');
      expect(task.priority).toBe('HIGH');
      expect(task.complexity).toBe(5);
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
