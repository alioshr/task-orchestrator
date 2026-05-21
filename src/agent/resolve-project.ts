/**
 * GET /agent/projects/resolve handler logic. Composes the BE
 * `findProjectByExactName` repo and projects the result into the locked
 * P2.a contract:
 *
 *   exact single match  -> 200 { project: { id, name } }
 *   no match            -> 200 { project: null, reason: 'NOT_FOUND' }
 *   ambiguous match     -> 422 AMBIGUOUS_PROJECT + details.candidates
 *   blank/missing name  -> 422 MISSING_FIELD (structural)
 *
 * Projects are projected to identity only (`{id, name}`) — no summary/version
 * leak through; the agent never hand-handles ids beyond this point.
 */
import { findProjectByExactName } from '../repos/projects';
import { mapBeFailure } from './adapter';

export interface ResolveProjectResponse {
  status: number;
  body: unknown;
}

export function resolveProject(name: string | null | undefined): ResolveProjectResponse {
  const trimmed = (name ?? '').trim();
  if (!trimmed) {
    return {
      status: 422,
      body: {
        success: false,
        code: 'MISSING_FIELD',
        error: '`name` query parameter is required',
      },
    };
  }

  const res = findProjectByExactName(trimmed);
  if (!res.success) {
    const mapped = mapBeFailure({ beCode: res.code, beError: res.error });
    return {
      status: mapped.status,
      body: { success: false, code: mapped.code, error: mapped.error },
    };
  }

  const { match, candidates } = res.data;

  if (candidates.length === 0) {
    return {
      status: 200,
      body: { success: true, data: { project: null, reason: 'NOT_FOUND' } },
    };
  }

  if (candidates.length > 1) {
    return {
      status: 422,
      body: {
        success: false,
        code: 'AMBIGUOUS_PROJECT',
        error: `Multiple projects share the name "${trimmed}"`,
        details: {
          candidates: candidates.map(c => ({ id: c.id, name: c.name })),
        },
      },
    };
  }

  // candidates.length === 1 -> match is non-null by construction.
  return {
    status: 200,
    body: { success: true, data: { project: { id: match!.id, name: match!.name } } },
  };
}
