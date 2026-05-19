/**
 * Task selection policy, extracted from the get_next_task MCP tool closure so
 * both MCP and the HTTP API compose one implementation. Behavior is identical
 * to the prior in-tool query: highest priority (HIGH>MEDIUM>LOW), then lowest
 * complexity, then oldest, among NEW tasks with no blockers.
 *
 * Returns the raw `tasks` row (parity decision A — the get_next_task MCP tool
 * emits the unmapped row; callers that want a clean shape map it themselves).
 */
import { queryOne, ok, err } from '../repos/base';
import type { Result } from '../domain/types';

/**
 * Explicit raw-row contract (parity decision A): the get_next_task MCP tool
 * emits the unmapped `tasks` row, so this service does the same. Columns mirror
 * the `tasks` schema verbatim — snake_case, JSON-as-string for blocked_by /
 * related_to — so callers cannot accidentally consume a "modernized" payload.
 * The GUI adapter is responsible for mapping these into a clean shape.
 */
export interface TaskRow {
  id: string;
  project_id: string | null;
  feature_id: string | null;
  title: string;
  summary: string;
  description: string | null;
  status: string;
  priority: string;
  complexity: number;
  blocked_by: string;
  blocked_reason: string | null;
  related_to: string;
  version: number;
  last_modified_by: string | null;
  created_at: string;
  modified_at: string;
  search_vector: string | null;
}

export function getNextTask(params: {
  projectId?: string;
  featureId?: string;
  priority?: string;
}): Result<TaskRow | null> {
  try {
    const conditions: string[] = ["status = 'NEW'", "blocked_by = '[]'"];
    const values: any[] = [];

    if (params.projectId) {
      conditions.push('project_id = ?');
      values.push(params.projectId);
    }
    if (params.featureId) {
      conditions.push('feature_id = ?');
      values.push(params.featureId);
    }
    if (params.priority) {
      conditions.push('priority = ?');
      values.push(params.priority.toUpperCase());
    }

    const sql = `SELECT * FROM tasks
      WHERE ${conditions.join(' AND ')}
      ORDER BY
        CASE priority WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 3 END ASC,
        complexity ASC,
        created_at ASC
      LIMIT 1`;

    const row = queryOne<TaskRow>(sql, values);
    return ok(row ?? null);
  } catch (error: any) {
    return err(error?.message ?? 'Failed to get next task', 'INTERNAL_ERROR');
  }
}
