// Human-client card edit (TUI + GUI): PATCH /ui/tasks/:id. Powers the TUI's
// "open $EDITOR on the card, save it back" flow. Version-checked like moveTo.
//
// Scope: the editable core fields (title, summary, description, priority,
// complexity). Section-body editing is a separate concern (sections carry their
// own ids/versions) and is not handled here.

import { updateTask } from '../repos/tasks';
import { Priority } from '../domain/types';

export type UiEditResponse =
  | { status: number; body: { success: true; data: unknown } }
  | { status: number; body: { success: false; code: string; error: string } };

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION_ERROR: 422,
  MISSING_FIELD: 422,
  INTERNAL_ERROR: 500,
};

const VALID_PRIORITIES = new Set<string>([Priority.HIGH, Priority.MEDIUM, Priority.LOW]);

function fail(status: number, code: string, error: string): UiEditResponse {
  return { status, body: { success: false, code, error } };
}

export function editTaskHandler(id: string, parsedBody: unknown): UiEditResponse {
  if (!id?.trim()) {
    return fail(422, 'MISSING_FIELD', '`id` is required');
  }
  if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }

  const body = parsedBody as Record<string, unknown>;
  const version = body.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail(422, 'MISSING_FIELD', '`version` (integer) is required');
  }

  const params: Parameters<typeof updateTask>[1] = { version };
  let touched = false;

  for (const field of ['title', 'summary', 'description'] as const) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        return fail(422, 'MISSING_FIELD', `\`${field}\` must be a string`);
      }
      params[field] = body[field] as string;
      touched = true;
    }
  }

  if (body.priority !== undefined) {
    if (typeof body.priority !== 'string' || !VALID_PRIORITIES.has(body.priority)) {
      return fail(422, 'MISSING_FIELD', '`priority` must be one of HIGH, MEDIUM, LOW');
    }
    params.priority = body.priority as Priority;
    touched = true;
  }

  if (body.complexity !== undefined) {
    if (typeof body.complexity !== 'number') {
      return fail(422, 'MISSING_FIELD', '`complexity` must be a number');
    }
    params.complexity = body.complexity;
    touched = true;
  }

  if (!touched) {
    return fail(422, 'MISSING_FIELD', 'no editable fields supplied (title, summary, description, priority, complexity)');
  }

  const res = updateTask(id.trim(), params);
  if (!res.success) {
    const code = res.code ?? 'INTERNAL_ERROR';
    return fail(STATUS_BY_CODE[code] ?? 500, code, res.error);
  }
  return { status: 200, body: { success: true, data: res.data } };
}
