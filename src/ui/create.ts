// Human-client create endpoints (TUI + GUI): POST /ui/projects/:id/features and
// POST /ui/features/:id/tasks. Powers the TUI's "open $EDITOR on a blank card,
// save it" creation flow. Granular (one entity at a time) — the agent bulk path
// is POST /agent/stories:plan; this is the human equivalent for incremental work.
//
// Priority defaults to MEDIUM and complexity to 1 so a barely-filled card still
// creates; only name/summary (feature) and title/summary (task) are required.

import { createFeature } from '../repos/features';
import { createTask } from '../repos/tasks';
import { Priority } from '../domain/types';

export type UiCreateResponse =
  | { status: number; body: { success: true; data: unknown } }
  | { status: number; body: { success: false; code: string; error: string } };

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION_ERROR: 422,
  INVALID_OPERATION: 422,
  MISSING_FIELD: 422,
  INTERNAL_ERROR: 500,
};

const VALID_PRIORITIES = new Set<string>([Priority.HIGH, Priority.MEDIUM, Priority.LOW]);

function fail(status: number, code: string, error: string): UiCreateResponse {
  return { status, body: { success: false, code, error } };
}

function asObject(body: unknown): Record<string, unknown> | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

// Required, non-blank string field.
function requireString(obj: Record<string, unknown>, field: string): string | UiCreateResponse {
  const v = obj[field];
  if (typeof v !== 'string' || !v.trim()) {
    return fail(422, 'MISSING_FIELD', `\`${field}\` is required`);
  }
  return v.trim();
}

// Optional priority: defaults to MEDIUM, but an explicit bad value is rejected.
function resolvePriority(obj: Record<string, unknown>): Priority | UiCreateResponse {
  if (obj.priority === undefined) return Priority.MEDIUM;
  if (typeof obj.priority !== 'string' || !VALID_PRIORITIES.has(obj.priority)) {
    return fail(422, 'MISSING_FIELD', '`priority` must be one of HIGH, MEDIUM, LOW');
  }
  return obj.priority as Priority;
}

function isFail(v: unknown): v is UiCreateResponse {
  return typeof v === 'object' && v !== null && 'status' in v;
}

export function createFeatureHandler(projectId: string, parsedBody: unknown): UiCreateResponse {
  if (!projectId?.trim()) {
    return fail(422, 'MISSING_FIELD', '`projectId` is required');
  }
  const body = asObject(parsedBody);
  if (!body) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }

  const name = requireString(body, 'name');
  if (isFail(name)) return name;
  const summary = requireString(body, 'summary');
  if (isFail(summary)) return summary;
  const priority = resolvePriority(body);
  if (isFail(priority)) return priority;

  const description = typeof body.description === 'string' ? body.description : undefined;

  const res = createFeature({
    projectId: projectId.trim(),
    name,
    summary,
    description,
    priority,
  });
  if (!res.success) {
    const code = res.code ?? 'INTERNAL_ERROR';
    return fail(STATUS_BY_CODE[code] ?? 500, code, res.error);
  }
  return { status: 201, body: { success: true, data: res.data } };
}

export function createTaskHandler(featureId: string, parsedBody: unknown): UiCreateResponse {
  if (!featureId?.trim()) {
    return fail(422, 'MISSING_FIELD', '`featureId` is required');
  }
  const body = asObject(parsedBody);
  if (!body) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }

  const title = requireString(body, 'title');
  if (isFail(title)) return title;
  const summary = requireString(body, 'summary');
  if (isFail(summary)) return summary;
  const priority = resolvePriority(body);
  if (isFail(priority)) return priority;

  let complexity = 1;
  if (body.complexity !== undefined) {
    if (typeof body.complexity !== 'number') {
      return fail(422, 'MISSING_FIELD', '`complexity` must be a number');
    }
    complexity = body.complexity;
  }

  const description = typeof body.description === 'string' ? body.description : undefined;

  const res = createTask({
    featureId: featureId.trim(),
    title,
    summary,
    description,
    priority,
    complexity,
  });
  if (!res.success) {
    const code = res.code ?? 'INTERNAL_ERROR';
    return fail(STATUS_BY_CODE[code] ?? 500, code, res.error);
  }
  return { status: 201, body: { success: true, data: res.data } };
}
