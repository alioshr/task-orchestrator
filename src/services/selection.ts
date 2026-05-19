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

export type TaskRow = Record<string, unknown>;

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
