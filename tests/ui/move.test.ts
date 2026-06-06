import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { Priority } from '../../src/domain/types';
import { moveEntityHandler } from '../../src/ui/move';

function seedTask() {
  const p = createProject({ name: `mh-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  const f = createFeature({ projectId: p.data.id, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  const t = createTask({ featureId: f.data.id, title: 'T', summary: 's', priority: Priority.HIGH, complexity: 1 });
  if (!t.success) throw new Error('seed task');
  return t.data; // { id, version, ... }
}

describe('moveEntityHandler (HTTP mapping)', () => {
  it('200 + unwrapped outcome on a valid move', () => {
    const t = seedTask();
    const res = moveEntityHandler('task', t.id, { targetStatus: 'CLOSED', version: t.version });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    if (res.body.success) expect((res.body.data as any).newStatus).toBe('CLOSED');
  });

  it('422 when the body is not a JSON object', () => {
    const t = seedTask();
    expect(moveEntityHandler('task', t.id, 'nope').status).toBe(422);
  });

  it('422 when targetStatus is missing', () => {
    const t = seedTask();
    expect(moveEntityHandler('task', t.id, { version: t.version }).status).toBe(422);
  });

  it('422 when version is missing or non-integer', () => {
    const t = seedTask();
    expect(moveEntityHandler('task', t.id, { targetStatus: 'ACTIVE' }).status).toBe(422);
    expect(moveEntityHandler('task', t.id, { targetStatus: 'ACTIVE', version: 1.5 }).status).toBe(422);
  });

  it('422 VALIDATION_ERROR for an invalid target state', () => {
    const t = seedTask();
    const res = moveEntityHandler('task', t.id, { targetStatus: 'BOGUS', version: t.version });
    expect(res.status).toBe(422);
    if (!res.body.success) expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('409 CONFLICT on a stale version', () => {
    const t = seedTask();
    const res = moveEntityHandler('task', t.id, { targetStatus: 'ACTIVE', version: t.version + 99 });
    expect(res.status).toBe(409);
    if (!res.body.success) expect(res.body.code).toBe('CONFLICT');
  });

  it('404 NOT_FOUND for an unknown id', () => {
    const res = moveEntityHandler('task', 'ffffffffffffffffffffffffffffffff', {
      targetStatus: 'ACTIVE',
      version: 1,
    });
    expect(res.status).toBe(404);
  });
});
