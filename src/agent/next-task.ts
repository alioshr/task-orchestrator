/**
 * GET /agent/tasks/next handler logic. Composes the BE `getNextTask`
 * selection service and maps its raw snake_case row into a clean P2.a
 * task shape; "nothing to do" is a BRANCHABLE 200 success state, not a
 * 404/422 (see design plan P2.a contract clarifications).
 *
 *   ready task            -> 200 { task: <clean shape> }
 *   no matching task      -> 200 { task: null, reason: 'NO_READY_TASK' }
 *   blank/missing project -> 422 MISSING_FIELD
 *
 * The "task" projection is identity + scheduling fields only — enough for
 * the agent to know what to act on. Full sections + parent feature context
 * come from GET /agent/tasks/:id/context.
 */
import { getNextTask, type TaskRow } from '../services/selection';
import { normalizeUuid } from '../repos/base';
import { mapBeFailure } from './adapter';

export interface NextTaskResponse {
  status: number;
  body: unknown;
}

interface CleanTask {
  id: string;
  title: string;
  summary: string;
  priority: string;
  complexity: number;
  status: string;
  featureId: string | null;
  projectId: string | null;
  version: number;
}

function mapRow(row: TaskRow): CleanTask {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    priority: row.priority,
    complexity: row.complexity,
    status: row.status,
    featureId: row.feature_id,
    projectId: row.project_id,
    version: row.version,
  };
}

// Accepts the BE's two id flavors: dashed RFC-4122 and 32-hex dashless (the
// same shapes block/unblock normalize). Anything else is treated as malformed
// input — sending it to getNextTask would silently return NO_READY_TASK and
// hide a real client error.
const UUID_SHAPE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

export function nextTask(projectId: string | null | undefined): NextTaskResponse {
  const trimmed = (projectId ?? '').trim();
  if (!trimmed) {
    return {
      status: 422,
      body: {
        success: false,
        code: 'MISSING_FIELD',
        error: '`projectId` query parameter is required',
      },
    };
  }
  if (!UUID_SHAPE.test(trimmed)) {
    return {
      status: 422,
      body: {
        success: false,
        code: 'MISSING_FIELD',
        error: '`projectId` must be a UUID',
      },
    };
  }

  const res = getNextTask({ projectId: normalizeUuid(trimmed) });
  if (!res.success) {
    const mapped = mapBeFailure({ beCode: res.code, beError: res.error });
    return {
      status: mapped.status,
      body: { success: false, code: mapped.code, error: mapped.error },
    };
  }

  if (res.data === null) {
    return {
      status: 200,
      body: { success: true, data: { task: null, reason: 'NO_READY_TASK' } },
    };
  }

  return {
    status: 200,
    body: { success: true, data: { task: mapRow(res.data) } },
  };
}
