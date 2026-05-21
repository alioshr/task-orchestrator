// Dependency field-write helper (Phase 1 spike, Task 1.3).
//
// Locked semantics (plan Resolved Decision 4 — NOT redesigned here): a
// dependency `{ fromTaskIndex: A, toTaskIndex: B, type: "BLOCKS" }` means
// "task A blocks task B", i.e. A's id is appended to B's `blocked_by`.
//
// There is no dependency repo / join table: "blocked_by" is a JSON column on
// the task row holding an array of blocker task ids (the dashless 32-hex-char
// ids from generateId()), and the tasks repo (repos/tasks.ts) has NO blocked_by
// mutator (updateTask only handles relatedTo). This helper is therefore the
// canonical owner of the BLOCKS field-write. It was originally extracted to
// mirror the (now-removed) manage-dependency MCP tool's BLOCKS create path,
// using the public DB primitives (queryOne / execute / now from repos/base):
//
//   current = parseJsonArray(B.blocked_by)
//   next    = current.includes(A) ? current : [...current, A]    // idempotent
//   UPDATE tasks SET blocked_by = ?, version = version + 1, modified_at = ?
//     WHERE id = ?   params [JSON.stringify(next), now(), B]
//
// version is incremented and modified_at set to now(); there is NO optimistic
// version check on this path (it is a fresh read+write inside one transaction).
//
// Scope/YAGNI: only the BLOCKS field-write A -> B.blocked_by. RELATES_TO,
// unblock/delete, cycle detection, and terminal-state guards are intentionally
// NOT implemented here.
//
// Transaction-safety: this helper does NOT open its own transaction. It
// composes correctly when called inside an already-open
// `transaction(() => ...)` (Task 1.4's composeStory will do exactly that),
// and is also correct standalone since each single statement autocommits.

import { queryOne, execute, now } from '../repos/base';

export interface AddBlockedByInput {
  /** Task A — the blocker. Its id is appended to the blocked task's blocked_by. */
  blockerTaskId: string;
  /** Task B — the blocked task. Its `blocked_by` JSON array is mutated. */
  blockedTaskId: string;
}

// Never throws; a caller inside a `transaction()` must throw on `success:false`
// to trigger rollback — a returned failure alone will not abort the enclosing
// transaction.
export type AddBlockedByResult =
  | {
      success: true;
      /** B's full `blocked_by` array after the (idempotent) append. */
      blockedBy: string[];
    }
  | { success: false; error: string };

// Mirrors manage-dependency.ts:36-44 exactly.
function parseJsonArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Append `blockerTaskId` (A) to `blockedTaskId` (B)'s `blocked_by` array
 * (semantics: A blocks B). Idempotent: a no-op if A is already present.
 * Mirrors the BE's manage-dependency.ts BLOCKS create field-write precisely.
 */
export function addBlockedBy(input: AddBlockedByInput): AddBlockedByResult {
  const { blockerTaskId, blockedTaskId } = input;

  // Message intentionally reworded vs the BE's entity-scoped wording ("Cannot
  // create a dependency from an entity to itself"): this helper is BLOCKS-only /
  // task-scoped, so this is a deliberate fidelity exception, not drift.
  if (blockerTaskId === blockedTaskId) {
    return { success: false, error: 'Cannot block a task with itself' };
  }

  const blocked = queryOne<{ id: string; blocked_by: string }>(
    'SELECT id, blocked_by FROM tasks WHERE id = ?',
    [blockedTaskId]
  );
  if (!blocked) {
    return { success: false, error: `Task not found: ${blockedTaskId}` };
  }

  const blocker = queryOne<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [blockerTaskId]);
  if (!blocker) {
    return { success: false, error: `Task not found: ${blockerTaskId}` };
  }

  const current = parseJsonArray(blocked.blocked_by);
  const next = current.includes(blockerTaskId) ? current : [...current, blockerTaskId];

  execute('UPDATE tasks SET blocked_by = ?, version = version + 1, modified_at = ? WHERE id = ?', [
    JSON.stringify(next),
    now(),
    blockedTaskId,
  ]);

  return { success: true, blockedBy: next };
}
