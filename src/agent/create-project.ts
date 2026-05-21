/**
 * POST /agent/projects handler logic. Composes the BE `createProject` repo and
 * projects the result into the P2.a envelope:
 *
 *   created                 -> 201 { success: true, data: { project: { id, name } } }
 *   missing/blank name      -> 422 MISSING_FIELD (structural)
 *   missing/blank summary   -> 422 MISSING_FIELD (structural)
 *   BE failure              -> mapped via mapBeFailure
 *
 * `summary` is required at the edge: createProject() rejects a blank summary
 * with VALIDATION_ERROR, so the endpoint catches it structurally as
 * MISSING_FIELD (mirroring `name`) rather than leaking the BE validation code.
 */
import { createProject } from '../repos/projects';
import { mapBeFailure } from './adapter';

export interface CreateProjectResponse {
  status: number;
  body: unknown;
}

export function createProjectHandler(body: unknown): CreateProjectResponse {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: 'request body must be a JSON object' },
    };
  }
  const obj = body as Record<string, unknown>;

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: '`name` is required' },
    };
  }

  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: '`summary` is required' },
    };
  }

  const description = typeof obj.description === 'string' ? obj.description : undefined;

  const res = createProject({ name, summary, description });
  if (!res.success) {
    const mapped = mapBeFailure({ beCode: res.code, beError: res.error });
    return { status: mapped.status, body: { success: false, code: mapped.code, error: mapped.error } };
  }

  return {
    status: 201,
    body: { success: true, data: { project: { id: res.data.id, name: res.data.name } } },
  };
}
