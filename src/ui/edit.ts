// Human-client card edit (TUI + GUI): PATCH /ui/{tasks,features}/:id. Powers the
// TUI's "open $EDITOR on the card, save it back" flow. Version-checked like moveTo.
//
// Scope: the editable core fields (task: title/summary/description/priority/
// complexity; feature: name/summary/description/priority) AND section bodies
// (an optional `sections` map of title -> content). Section rows carry their own
// id/version, resolved internally by updateEntitySections, so the client only
// ever sends title -> content. A field change is version-checked against the
// entity; section-only edits are allowed (no field change required).

import { updateTask, getTask } from '../repos/tasks';
import { updateFeature, getFeature } from '../repos/features';
import { updateEntitySections } from '../services/sections';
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

function isFail(v: unknown): v is UiEditResponse {
  return typeof v === 'object' && v !== null && 'status' in (v as Record<string, unknown>);
}

// Optional `sections` map: title -> content (both strings). Returns the parsed
// map, undefined (absent), or a 422 response.
function parseSections(body: Record<string, unknown>): Record<string, string> | UiEditResponse | undefined {
  if (body.sections === undefined) return undefined;
  const s = body.sections;
  if (typeof s !== 'object' || s === null || Array.isArray(s)) {
    return fail(422, 'MISSING_FIELD', '`sections` must be an object of title -> content');
  }
  const out: Record<string, string> = {};
  for (const [title, content] of Object.entries(s as Record<string, unknown>)) {
    if (typeof content !== 'string') {
      return fail(422, 'MISSING_FIELD', `section \`${title}\` content must be a string`);
    }
    out[title] = content;
  }
  return out;
}

// Shared body guard: returns the version, or a 422 response.
function requireVersion(parsedBody: unknown, id: string): { version: number; body: Record<string, unknown> } | UiEditResponse {
  if (!id?.trim()) return fail(422, 'MISSING_FIELD', '`id` is required');
  if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return fail(422, 'MISSING_FIELD', 'request body must be a JSON object');
  }
  const body = parsedBody as Record<string, unknown>;
  const version = body.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail(422, 'MISSING_FIELD', '`version` (integer) is required');
  }
  return { version, body };
}

export function editTaskHandler(id: string, parsedBody: unknown): UiEditResponse {
  const guard = requireVersion(parsedBody, id);
  if (isFail(guard)) return guard;
  const { version, body } = guard;

  const params: Parameters<typeof updateTask>[1] = { version };
  let touchedFields = false;

  for (const field of ['title', 'summary', 'description'] as const) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        return fail(422, 'MISSING_FIELD', `\`${field}\` must be a string`);
      }
      params[field] = body[field] as string;
      touchedFields = true;
    }
  }
  if (body.priority !== undefined) {
    if (typeof body.priority !== 'string' || !VALID_PRIORITIES.has(body.priority)) {
      return fail(422, 'MISSING_FIELD', '`priority` must be one of HIGH, MEDIUM, LOW');
    }
    params.priority = body.priority as Priority;
    touchedFields = true;
  }
  if (body.complexity !== undefined) {
    if (typeof body.complexity !== 'number') {
      return fail(422, 'MISSING_FIELD', '`complexity` must be a number');
    }
    params.complexity = body.complexity;
    touchedFields = true;
  }

  const sections = parseSections(body);
  if (isFail(sections)) return sections;

  if (!touchedFields && sections === undefined) {
    return fail(422, 'MISSING_FIELD', 'no editable fields or sections supplied');
  }

  let entity: unknown;
  if (touchedFields) {
    const res = updateTask(id.trim(), params);
    if (!res.success) {
      return fail(STATUS_BY_CODE[res.code ?? 'INTERNAL_ERROR'] ?? 500, res.code ?? 'INTERNAL_ERROR', res.error);
    }
    entity = res.data;
  } else {
    const got = getTask(id.trim());
    if (!got.success) {
      return fail(STATUS_BY_CODE[got.code ?? 'INTERNAL_ERROR'] ?? 500, got.code ?? 'INTERNAL_ERROR', got.error);
    }
    entity = got.data;
  }

  let sectionsResult: unknown;
  if (sections !== undefined) {
    const secRes = updateEntitySections('task', id.trim(), sections);
    if (!secRes.success) {
      return fail(STATUS_BY_CODE[secRes.code ?? 'INTERNAL_ERROR'] ?? 500, secRes.code ?? 'INTERNAL_ERROR', secRes.error);
    }
    sectionsResult = secRes.data;
  }

  return { status: 200, body: { success: true, data: { entity, sections: sectionsResult } } };
}

export function editFeatureHandler(id: string, parsedBody: unknown): UiEditResponse {
  const guard = requireVersion(parsedBody, id);
  if (isFail(guard)) return guard;
  const { version, body } = guard;

  const params: Parameters<typeof updateFeature>[1] = { version };
  let touchedFields = false;

  for (const field of ['name', 'summary', 'description'] as const) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        return fail(422, 'MISSING_FIELD', `\`${field}\` must be a string`);
      }
      params[field] = body[field] as string;
      touchedFields = true;
    }
  }
  if (body.priority !== undefined) {
    if (typeof body.priority !== 'string' || !VALID_PRIORITIES.has(body.priority)) {
      return fail(422, 'MISSING_FIELD', '`priority` must be one of HIGH, MEDIUM, LOW');
    }
    params.priority = body.priority as Priority;
    touchedFields = true;
  }

  const sections = parseSections(body);
  if (isFail(sections)) return sections;

  if (!touchedFields && sections === undefined) {
    return fail(422, 'MISSING_FIELD', 'no editable fields or sections supplied');
  }

  let entity: unknown;
  if (touchedFields) {
    const res = updateFeature(id.trim(), params);
    if (!res.success) {
      return fail(STATUS_BY_CODE[res.code ?? 'INTERNAL_ERROR'] ?? 500, res.code ?? 'INTERNAL_ERROR', res.error);
    }
    entity = res.data;
  } else {
    const got = getFeature(id.trim());
    if (!got.success) {
      return fail(STATUS_BY_CODE[got.code ?? 'INTERNAL_ERROR'] ?? 500, got.code ?? 'INTERNAL_ERROR', got.error);
    }
    entity = got.data;
  }

  let sectionsResult: unknown;
  if (sections !== undefined) {
    const secRes = updateEntitySections('feature', id.trim(), sections);
    if (!secRes.success) {
      return fail(STATUS_BY_CODE[secRes.code ?? 'INTERNAL_ERROR'] ?? 500, secRes.code ?? 'INTERNAL_ERROR', secRes.error);
    }
    sectionsResult = secRes.data;
  }

  return { status: 200, body: { success: true, data: { entity, sections: sectionsResult } } };
}
