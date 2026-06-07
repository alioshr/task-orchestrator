import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature, getFeature } from '../../src/repos/features';
import { createTask, getTask } from '../../src/repos/tasks';
import { addBlockedBy } from '../../src/compose/deps';
import { moveEntity } from '../../src/services/lifecycle';
import { execute } from '../../src/repos/base';
import { Priority } from '../../src/domain/types';

// moveEntity is the human (TUI/GUI) freeform transition: any valid state, in any
// direction (reopen from terminal, move while blocked) — but it MUST reuse
// advanceEntity's side-effect core (auto-unblock dependents + feature roll-up)
// and the version check. These tests pin exactly that.

function newProject(): string {
  const p = createProject({ name: `mv-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  return p.data.id;
}
function newFeature(projectId: string): string {
  const f = createFeature({ projectId, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  return f.data.id;
}
function newTask(featureId: string, title = 'T') {
  const t = createTask({ featureId, title, summary: 's', priority: Priority.HIGH, complexity: 1 });
  if (!t.success) throw new Error('seed task');
  return t.data;
}
function task(id: string) {
  const t = getTask(id);
  if (!t.success) throw new Error('read task');
  return t.data;
}

describe('moveEntity', () => {
  it('moves a task straight to a non-adjacent state (freeform — advance cannot)', () => {
    const t = newTask(newFeature(newProject()));
    const res = moveEntity({ containerType: 'task', id: t.id, version: t.version, targetStatus: 'CLOSED' });
    expect(res.success).toBe(true);
    expect(task(t.id).status).toBe('CLOSED');
  });

  it('reopens a terminal task (no terminal guard)', () => {
    const t = newTask(newFeature(newProject()));
    moveEntity({ containerType: 'task', id: t.id, version: t.version, targetStatus: 'CLOSED' });
    const res = moveEntity({ containerType: 'task', id: t.id, version: task(t.id).version, targetStatus: 'ACTIVE' });
    expect(res.success).toBe(true);
    expect(task(t.id).status).toBe('ACTIVE');
  });

  it('moves a blocked task (human override of the blocked guard)', () => {
    const f = newFeature(newProject());
    const a = newTask(f, 'A');
    const b = newTask(f, 'B');
    addBlockedBy({ blockerTaskId: a.id, blockedTaskId: b.id });
    expect(task(b.id).blockedBy).toContain(a.id);

    const res = moveEntity({ containerType: 'task', id: b.id, version: task(b.id).version, targetStatus: 'ACTIVE' });
    expect(res.success).toBe(true);
    expect(task(b.id).status).toBe('ACTIVE');
  });

  it('auto-unblocks dependents when moved to a terminal state (shared side-effect core)', () => {
    const f = newFeature(newProject());
    const a = newTask(f, 'A');
    const b = newTask(f, 'B');
    addBlockedBy({ blockerTaskId: a.id, blockedTaskId: b.id });
    expect(task(b.id).blockedBy).toContain(a.id);

    const res = moveEntity({ containerType: 'task', id: a.id, version: task(a.id).version, targetStatus: 'CLOSED' });
    expect(res.success).toBe(true);
    expect(task(b.id).blockedBy).not.toContain(a.id);
  });

  it('rolls the parent feature up to CLOSED when its only task is moved to CLOSED', () => {
    const f = newFeature(newProject());
    const t = newTask(f);
    moveEntity({ containerType: 'task', id: t.id, version: t.version, targetStatus: 'CLOSED' });
    const feature = getFeature(f);
    expect(feature.success).toBe(true);
    if (feature.success) expect(feature.data.status).toBe('CLOSED');
  });

  it('warns about stranded dependents when a blocker is terminated (no auto-unblock)', () => {
    const f = newFeature(newProject());
    const a = newTask(f, 'A');
    const b = newTask(f, 'B');
    addBlockedBy({ blockerTaskId: a.id, blockedTaskId: b.id });

    const res = moveEntity({
      containerType: 'task',
      id: a.id,
      version: task(a.id).version,
      targetStatus: 'WILL_NOT_IMPLEMENT',
    });
    expect(res.success).toBe(true);
    if (!res.success) return;
    // Surfaces the dependent that A was blocking...
    expect(res.data.affectedDependents).toEqual([{ id: b.id, type: 'task' }]);
    // ...but does NOT auto-unblock it (terminate leaves dependents for reassessment).
    expect(task(b.id).blockedBy).toContain(a.id);
  });

  it('reports no affectedDependents for a non-terminal move', () => {
    const f = newFeature(newProject());
    const a = newTask(f, 'A');
    const b = newTask(f, 'B');
    addBlockedBy({ blockerTaskId: a.id, blockedTaskId: b.id });

    const res = moveEntity({ containerType: 'task', id: a.id, version: task(a.id).version, targetStatus: 'ACTIVE' });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.affectedDependents ?? []).toEqual([]);
  });

  it("warns about the parent feature's dependents when terminating its last task cascades it to WNI", () => {
    const projectId = newProject();
    const f = newFeature(projectId);
    const t = newTask(f); // the feature's only task
    // X depends on the feature f (f blocks X).
    const x = newTask(newFeature(projectId), 'X');
    execute('UPDATE tasks SET blocked_by = ? WHERE id = ?', [JSON.stringify([f]), x.id]);

    const res = moveEntity({ containerType: 'task', id: t.id, version: t.version, targetStatus: 'WILL_NOT_IMPLEMENT' });
    expect(res.success).toBe(true);
    if (!res.success) return;
    const feature = getFeature(f);
    if (feature.success) expect(feature.data.status).toBe('WILL_NOT_IMPLEMENT');
    expect(res.data.affectedDependents).toContainEqual({ id: x.id, type: 'task' });
  });

  it('rejects an invalid target state', () => {
    const t = newTask(newFeature(newProject()));
    const res = moveEntity({ containerType: 'task', id: t.id, version: t.version, targetStatus: 'BOGUS' });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a stale version with CONFLICT', () => {
    const t = newTask(newFeature(newProject()));
    const res = moveEntity({ containerType: 'task', id: t.id, version: t.version + 99, targetStatus: 'ACTIVE' });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.code).toBe('CONFLICT');
  });
});
