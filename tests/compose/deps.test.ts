import { test, expect } from 'bun:test';
import { Priority } from '../../src/domain/types';
import { createTask, getTask } from '../../src/repos/tasks';
import { transaction } from '../../src/db/client';
import { addBlockedBy } from '../../src/compose/deps';

// Runs against the REAL migrated temp DB (the bun:test preload preload: runMigrations
// + initConfig already ran). No mocks. Tasks are arranged via the BE's real
// createTask repo and re-read via the BE's real getTask, asserting the helper
// mirrors the BE's `blocked_by` field-write (manage-dependency.ts setBlockedBy:
// JSON array of task ids, version+1, modified_at=now).
//
// The temp DB is SHARED and order-independent across compose test files, so
// every assertion is scoped to the specific task ids this file creates — never
// a global count.

let seq = 0;
function makeTask(prefix: string): string {
  seq += 1;
  const created = createTask({
    title: `${prefix}-${seq}-${Date.now()}`,
    summary: `summary for ${prefix}`,
    priority: Priority.MEDIUM,
    complexity: 1,
  });
  if (!created.success) {
    throw new Error(`fixture createTask failed: ${created.error}`);
  }
  return created.data.id;
}

function blockedByOf(taskId: string): string[] {
  const got = getTask(taskId);
  if (!got.success) throw new Error(`getTask failed: ${got.error}`);
  return got.data.blockedBy;
}

test('A blocks B -> A id is appended to B.blockedBy (semantics: A blocks B)', () => {
  const a = makeTask('blocker-A');
  const b = makeTask('blocked-B');

  // Fresh task: B is blocked by nothing yet.
  expect(blockedByOf(b)).toEqual([]);

  const res = addBlockedBy({ blockerTaskId: a, blockedTaskId: b });

  expect(res.success).toBe(true);

  const after = blockedByOf(b);
  expect(after).toContain(a);
  // A blocks B, NOT the reverse: A's own blockedBy stays empty.
  expect(blockedByOf(a)).toEqual([]);
});

test('idempotent: applying A->B twice keeps A in B.blockedBy exactly once', () => {
  const a = makeTask('idem-blocker-A');
  const b = makeTask('idem-blocked-B');

  const first = addBlockedBy({ blockerTaskId: a, blockedTaskId: b });
  expect(first.success).toBe(true);

  // Second application must neither error nor duplicate.
  const second = addBlockedBy({ blockerTaskId: a, blockedTaskId: b });
  expect(second.success).toBe(true);

  const after = blockedByOf(b);
  expect(after.filter((id) => id === a)).toHaveLength(1);
});

test('preserves pre-existing blockers (append, not overwrite)', () => {
  const a1 = makeTask('multi-blocker-A1');
  const a2 = makeTask('multi-blocker-A2');
  const b = makeTask('multi-blocked-B');

  expect(addBlockedBy({ blockerTaskId: a1, blockedTaskId: b }).success).toBe(true);
  expect(addBlockedBy({ blockerTaskId: a2, blockedTaskId: b }).success).toBe(true);

  const after = blockedByOf(b);
  expect(after).toContain(a1);
  expect(after).toContain(a2);
});

test('runs correctly inside an already-open transaction(() => ...) and persists', () => {
  const a = makeTask('txn-blocker-A');
  const b = makeTask('txn-blocked-B');

  const res = transaction(() => addBlockedBy({ blockerTaskId: a, blockedTaskId: b }));
  expect(res.success).toBe(true);

  // Re-fetch AFTER the transaction committed: the write persisted.
  expect(blockedByOf(b)).toContain(a);
});

test('returns a typed failure when the blocked task does not exist', () => {
  const a = makeTask('missing-target-blocker-A');

  const res = addBlockedBy({
    blockerTaskId: a,
    blockedTaskId: 'does-not-exist-deadbeef',
  });

  expect(res.success).toBe(false);
  if (res.success) return;
  expect(res.error).toBeTruthy();
});

test('returns a typed failure when the blocker task does not exist', () => {
  const b = makeTask('missing-blocker-target-B');

  const res = addBlockedBy({
    blockerTaskId: 'does-not-exist-deadbeef',
    blockedTaskId: b,
  });

  expect(res.success).toBe(false);
  if (res.success) return;
  expect(res.error).toBeTruthy();
});
