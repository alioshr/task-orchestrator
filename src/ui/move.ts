// Human-client freeform transition endpoint (TUI + GUI): POST /ui/{tasks,
// features}/:id/moveTo. Wraps the moveEntity service and maps its result codes
// onto HTTP. The human UI passes the `version` it read with the board, so this
// path is version-checked (409 on a concurrent edit) — unlike the agent
// lifecycle endpoints, which manage version server-side.

import { moveEntity, revertEntity } from '../services/lifecycle';

export type UiMoveResponse =
  | { status: number; body: { success: true; data: unknown } }
  | { status: number; body: { success: false; code: string; error: string } };

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  CONFLICT: 409,
  BLOCKED: 409,
  VALIDATION_ERROR: 422,
  MISSING_FIELD: 422,
  INVALID_OPERATION: 422,
  INTERNAL_ERROR: 500,
};

function fail(status: number, code: string, error: string): UiMoveResponse {
  return { status, body: { success: false, code, error } };
}

export function moveEntityHandler(
  containerType: 'task' | 'feature',
  id: string,
  parsedBody: unknown
): UiMoveResponse {
  if (!id?.trim()) {
    return fail(422, 'MISSING_FIELD', '`id` is required');
  }
  if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }

  const body = parsedBody as Record<string, unknown>;
  const targetStatus = body.targetStatus;
  if (typeof targetStatus !== 'string' || !targetStatus.trim()) {
    return fail(422, 'MISSING_FIELD', '`targetStatus` is required');
  }
  const version = body.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail(422, 'MISSING_FIELD', '`version` (integer) is required');
  }

  const res = moveEntity({
    containerType,
    id: id.trim(),
    version,
    targetStatus: targetStatus.trim(),
  });

  if (!res.success) {
    const code = res.code ?? 'INTERNAL_ERROR';
    return fail(STATUS_BY_CODE[code] ?? 500, code, res.error);
  }

  return {
    status: 200,
    body: {
      success: true,
      data: {
        entity: res.data.entity,
        oldStatus: res.data.oldStatus,
        newStatus: res.data.newStatus,
        messages: res.data.messages,
        affectedDependents: res.data.affectedDependents,
      },
    },
  };
}

// Human-client revert endpoint (TUI + GUI): POST /ui/{tasks,features}/:id/revert.
// Wraps the revertEntity service (step one pipeline state back). Body carries only
// the `version` read with the board, so it is version-checked like moveTo.
export function revertEntityHandler(
  containerType: 'task' | 'feature',
  id: string,
  parsedBody: unknown
): UiMoveResponse {
  if (!id?.trim()) {
    return fail(422, 'MISSING_FIELD', '`id` is required');
  }
  if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }

  const version = (parsedBody as Record<string, unknown>).version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail(422, 'MISSING_FIELD', '`version` (integer) is required');
  }

  const res = revertEntity({ containerType, id: id.trim(), version });

  if (!res.success) {
    const code = res.code ?? 'INTERNAL_ERROR';
    return fail(STATUS_BY_CODE[code] ?? 500, code, res.error);
  }

  return {
    status: 200,
    body: {
      success: true,
      data: {
        entity: res.data.entity,
        oldStatus: res.data.oldStatus,
        newStatus: res.data.newStatus,
        messages: res.data.messages,
      },
    },
  };
}
