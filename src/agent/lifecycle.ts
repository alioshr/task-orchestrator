/**
 * POST /agent/tasks/:id/{start,complete,block} handler logic.
 *
 * Composes the BE lifecycle services (advanceEntity / blockEntity). The agent
 * NEVER passes a version: the handler fetches the current task, calls the
 * service with that version, and on CONFLICT retries once with a re-fetched
 * version (concurrent mutation race). A second CONFLICT surfaces as 500
 * INTERNAL — concurrent contention is not a user-visible failure mode.
 *
 * Locked semantics (P2.a):
 *   - start    : bodyless; one advance step. NEW -> ACTIVE on a fresh task.
 *   - complete : bodyless; one advance step. ACTIVE -> CLOSED on an active task.
 *   - block    : { reason: string, blockedBy?: string[] }. reason is ALWAYS
 *                required. If blockedBy is omitted, the BE is called with
 *                'NO_OP' (reason carries the explanation).
 */
import {
  advanceEntity,
  blockEntity,
  type AdvanceOutcome,
  type BlockOutcome,
} from '../services/lifecycle';
import { getTask } from '../repos/tasks';
import { normalizeUuid } from '../repos/base';
import type { Result } from '../domain/types';
import { mapBeFailure } from './adapter';

const UUID_SHAPE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

export interface LifecycleResponse {
  status: number;
  body: unknown;
}

function fail(status: number, code: string, error: string): LifecycleResponse {
  return { status, body: { success: false, code, error } };
}

function validateId(taskId: string): LifecycleResponse | null {
  if (!taskId?.trim()) return fail(422, 'MISSING_FIELD', '`id` is required');
  if (!UUID_SHAPE.test(taskId.trim())) return fail(422, 'MISSING_FIELD', '`id` must be a UUID');
  return null;
}

// Map a raw `tasks` row (snake_case columns) into the clean P2.a task
// projection — same shape next-task uses, so an agent sees one task shape
// across `next`, `start`, `complete`, `block`.
function cleanTask(row: Record<string, unknown>): {
  id: string; title: string; summary: string; priority: string; complexity: number;
  status: string; featureId: string | null; projectId: string | null; version: number;
  blockedReason: string | null;
} {
  return {
    id: row.id as string,
    title: row.title as string,
    summary: row.summary as string,
    priority: row.priority as string,
    complexity: row.complexity as number,
    status: row.status as string,
    featureId: (row.feature_id as string | null) ?? null,
    projectId: (row.project_id as string | null) ?? null,
    version: row.version as number,
    blockedReason: (row.blocked_reason as string | null) ?? null,
  };
}

// Run a write that depends on the current task version. On a stale version
// (concurrent mutation), retry once with a freshly-fetched version. Anything
// else (including a second CONFLICT) is surfaced unchanged.
function withVersionRetry<T>(
  taskId: string,
  call: (version: number) => Result<T>
): Result<T> {
  const first = getTask(taskId);
  if (!first.success) return first as Result<T>;

  let r = call(first.data.version);
  if (r.success || r.code !== 'CONFLICT') return r;

  const refetched = getTask(taskId);
  if (!refetched.success) return refetched as Result<T>;
  return call(refetched.data.version);
}

function advanceResponse(taskId: string): LifecycleResponse {
  const r = withVersionRetry<AdvanceOutcome>(taskId, version =>
    advanceEntity({ containerType: 'task', id: taskId, version })
  );
  if (!r.success) {
    const m = mapBeFailure({ beCode: r.code, beError: r.error });
    return fail(m.status, m.code, m.error);
  }
  return {
    status: 200,
    body: {
      success: true,
      data: {
        task: cleanTask(r.data.entity),
        transition: { from: r.data.oldStatus, to: r.data.newStatus },
      },
    },
  };
}

export function startTask(taskId: string): LifecycleResponse {
  const guard = validateId(taskId);
  if (guard) return guard;
  return advanceResponse(normalizeUuid(taskId));
}

export function completeTask(taskId: string): LifecycleResponse {
  const guard = validateId(taskId);
  if (guard) return guard;
  return advanceResponse(normalizeUuid(taskId));
}

export function blockTask(taskId: string, parsedBody: unknown): LifecycleResponse {
  const guard = validateId(taskId);
  if (guard) return guard;
  const id = normalizeUuid(taskId);

  if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }
  const body = parsedBody as Record<string, unknown>;

  if (typeof body.reason !== 'string' || body.reason.trim().length === 0) {
    return fail(422, 'MISSING_FIELD', '`reason` is required');
  }
  const reason = body.reason.trim();

  let blockedBy: string[] | 'NO_OP';
  if (body.blockedBy === undefined) {
    blockedBy = 'NO_OP';
  } else if (Array.isArray(body.blockedBy)) {
    if (body.blockedBy.length === 0) {
      blockedBy = 'NO_OP';
    } else {
      for (let i = 0; i < body.blockedBy.length; i++) {
        if (typeof body.blockedBy[i] !== 'string') {
          return fail(422, 'MISSING_FIELD', `\`blockedBy[${i}]\` must be a string`);
        }
      }
      blockedBy = body.blockedBy as string[];
    }
  } else {
    return fail(422, 'MISSING_FIELD', '`blockedBy` must be an array of UUID strings');
  }

  const r = withVersionRetry<BlockOutcome>(id, version =>
    blockEntity({
      containerType: 'task',
      id,
      version,
      blockedBy,
      blockedReason: reason,
    })
  );
  if (!r.success) {
    const m = mapBeFailure({ beCode: r.code, beError: r.error });
    return fail(m.status, m.code, m.error);
  }
  return {
    status: 200,
    body: {
      success: true,
      data: {
        task: cleanTask(r.data.entity),
        addedBlockers: r.data.addedBlockers,
        totalBlockers: r.data.totalBlockers,
      },
    },
  };
}
