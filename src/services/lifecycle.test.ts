import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import { initConfig, resetConfig } from '../config';
import { createProject } from '../repos/projects';
import { createFeature, getFeature } from '../repos/features';
import { createTask, getTask } from '../repos/tasks';
import { execute, queryOne } from '../repos/base';
import { Priority } from '../domain/types';
import { advanceEntity, blockEntity, unblockEntity, revertEntity } from './lifecycle';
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

function mkFeature() {
  const f = createFeature({ name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error(f.error);
  return f.data;
}
function mkTask(featureId?: string, title = 'T') {
  const t = createTask({ featureId, title, summary: 's', priority: Priority.HIGH, complexity: 3 });
  if (!t.success) throw new Error(t.error);
  return t.data;
}

describe('advanceEntity service', () => {
  it('advances a task NEW -> ACTIVE and bumps version', () => {
    const t = mkTask();
    const res = advanceEntity({ containerType: 'task', id: t.id, version: 1 });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.oldStatus).toBe('NEW');
    expect(res.data.newStatus).toBe('ACTIVE');
    expect((res.data.entity as any).status).toBe('ACTIVE');
    expect((res.data.entity as any).version).toBe(2);
  });

  it('rejects a version conflict with code CONFLICT', () => {
    const t = mkTask();
    const res = advanceEntity({ containerType: 'task', id: t.id, version: 999 });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('CONFLICT');
  });

  it('rejects a terminal entity with INVALID_OPERATION', () => {
    const t = mkTask();
    // NEW -> ACTIVE -> CLOSED (terminal)
    const r1 = advanceEntity({ containerType: 'task', id: t.id, version: 1 });
    expect(r1.success).toBe(true);
    const r2 = advanceEntity({ containerType: 'task', id: t.id, version: 2 });
    expect(r2.success).toBe(true);
    const r3 = advanceEntity({ containerType: 'task', id: t.id, version: 3 });
    expect(r3.success).toBe(false);
    if (r3.success) return;
    expect(r3.code).toBe('INVALID_OPERATION');
  });

  it('rejects a blocked entity with BLOCKED', () => {
    const t = mkTask();
    execute('UPDATE tasks SET blocked_by = \'["x"]\' WHERE id = ?', [t.id]);
    const res = advanceEntity({ containerType: 'task', id: t.id, version: 1 });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('BLOCKED');
  });

  it('rejects a missing id with NOT_FOUND', () => {
    const res = advanceEntity({
      containerType: 'task',
      id: '00000000-0000-0000-0000-000000000000',
      version: 1,
    });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('NOT_FOUND');
  });

  it('auto-advances parent feature when task starts (NEW -> ACTIVE)', () => {
    const f = mkFeature();
    const t = mkTask(f.id);
    const res = advanceEntity({ containerType: 'task', id: t.id, version: 1 });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.featureTransitionMsg).toContain('Feature auto-advanced to ACTIVE');
    const reloaded = getFeature(f.id);
    expect(reloaded.success).toBe(true);
    if (!reloaded.success) return;
    expect(reloaded.data.status).toBe('ACTIVE');
  });

  it('auto-unblocks dependents when reaching CLOSED', () => {
    const blocker = mkTask(undefined, 'blocker');
    const dependent = mkTask(undefined, 'dependent');
    execute('UPDATE tasks SET blocked_by = ? WHERE id = ?', [JSON.stringify([blocker.id]), dependent.id]);

    // Blocker NEW -> ACTIVE -> CLOSED
    const r1 = advanceEntity({ containerType: 'task', id: blocker.id, version: 1 });
    expect(r1.success).toBe(true);
    const r2 = advanceEntity({ containerType: 'task', id: blocker.id, version: 2 });
    expect(r2.success).toBe(true);
    if (!r2.success) return;
    expect(r2.data.newStatus).toBe('CLOSED');
    expect(r2.data.unblockedEntities).toEqual([{ id: dependent.id, type: 'task' }]);

    // Dependent's blocked_by should now be empty.
    const row = queryOne<{ blocked_by: string }>('SELECT blocked_by FROM tasks WHERE id = ?', [dependent.id]);
    expect(row?.blocked_by).toBe('[]');
  });
});

describe('revertEntity service', () => {
  it('reverts a task ACTIVE -> NEW and bumps version', () => {
    const t = mkTask();
    advanceEntity({ containerType: 'task', id: t.id, version: 1 }); // -> ACTIVE (v2)
    const res = revertEntity({ containerType: 'task', id: t.id, version: 2 });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.oldStatus).toBe('ACTIVE');
    expect(res.data.newStatus).toBe('NEW');
    expect((res.data.entity as any).status).toBe('NEW');
    expect((res.data.entity as any).version).toBe(3);
  });

  it('rejects a version conflict with code CONFLICT', () => {
    const t = mkTask();
    advanceEntity({ containerType: 'task', id: t.id, version: 1 });
    const res = revertEntity({ containerType: 'task', id: t.id, version: 999 });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('CONFLICT');
  });

  it('refuses to revert from a terminal state with INVALID_OPERATION', () => {
    const t = mkTask();
    advanceEntity({ containerType: 'task', id: t.id, version: 1 }); // ACTIVE
    advanceEntity({ containerType: 'task', id: t.id, version: 2 }); // CLOSED (terminal)
    const res = revertEntity({ containerType: 'task', id: t.id, version: 3 });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('INVALID_OPERATION');
  });

  it('refuses to revert from the first pipeline state with INVALID_OPERATION', () => {
    const t = mkTask(); // NEW
    const res = revertEntity({ containerType: 'task', id: t.id, version: 1 });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('INVALID_OPERATION');
  });

  it('rejects a missing id with NOT_FOUND', () => {
    const res = revertEntity({
      containerType: 'task',
      id: '00000000-0000-0000-0000-000000000000',
      version: 1,
    });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('NOT_FOUND');
  });
});

describe('blockEntity service', () => {
  it('merges new UUID blockers (idempotent)', () => {
    const a = mkTask(undefined, 'a');
    const b = mkTask(undefined, 'b');
    const r1 = blockEntity({ containerType: 'task', id: a.id, version: 1, blockedBy: [b.id] });
    expect(r1.success).toBe(true);
    if (!r1.success) return;
    expect(r1.data.addedBlockers).toContain(b.id.replace(/-/g, '').toLowerCase());
    // Idempotent second call: nothing new added.
    const r2 = blockEntity({ containerType: 'task', id: a.id, version: 2, blockedBy: [b.id] });
    expect(r2.success).toBe(true);
    if (!r2.success) return;
    expect(r2.data.addedBlockers).toEqual([]);
  });

  it('requires blockedReason when blockedBy is NO_OP', () => {
    const t = mkTask();
    const res = blockEntity({ containerType: 'task', id: t.id, version: 1, blockedBy: 'NO_OP' });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.error).toContain('blockedReason is required');
  });

  it('rejects unknown blocker id with VALIDATION_ERROR', () => {
    const t = mkTask();
    const res = blockEntity({
      containerType: 'task',
      id: t.id,
      version: 1,
      blockedBy: ['ffffffffffffffffffffffffffffffff'],
    });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('VALIDATION_ERROR');
  });

  it('rejects blocking a terminal entity', () => {
    const t = mkTask();
    advanceEntity({ containerType: 'task', id: t.id, version: 1 });
    advanceEntity({ containerType: 'task', id: t.id, version: 2 }); // CLOSED
    const res = blockEntity({ containerType: 'task', id: t.id, version: 3, blockedBy: 'NO_OP', blockedReason: 'r' });
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('INVALID_OPERATION');
  });
});

describe('unblockEntity service', () => {
  it('removes specified blockers (and clears reason when NO_OP gone)', () => {
    const a = mkTask(undefined, 'a');
    const b = mkTask(undefined, 'b');
    blockEntity({ containerType: 'task', id: a.id, version: 1, blockedBy: [b.id] });
    blockEntity({ containerType: 'task', id: a.id, version: 2, blockedBy: 'NO_OP', blockedReason: 'r' });

    const cleanB = b.id.replace(/-/g, '').toLowerCase();
    const res = unblockEntity({ containerType: 'task', id: a.id, version: 3, blockedBy: [cleanB] });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.removedBlockers).toEqual([cleanB]);
    expect(res.data.remainingBlockers).toEqual(['NO_OP']);
    expect(res.data.isFullyUnblocked).toBe(false);

    const res2 = unblockEntity({ containerType: 'task', id: a.id, version: 4, blockedBy: 'NO_OP' });
    expect(res2.success).toBe(true);
    if (!res2.success) return;
    expect(res2.data.isFullyUnblocked).toBe(true);
    expect((res2.data.entity as any).blocked_reason).toBeNull();
  });

  it('is idempotent when no matching blockers exist', () => {
    const t = mkTask();
    const res = unblockEntity({
      containerType: 'task',
      id: t.id,
      version: 1,
      blockedBy: ['ffffffffffffffffffffffffffffffff'],
    });
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.removedBlockers).toEqual([]);
  });
});
