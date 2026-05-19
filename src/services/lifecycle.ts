/**
 * Lifecycle orchestration services, extracted verbatim from the advance/block/
 * unblock MCP tool closures so both MCP and the HTTP API compose one
 * implementation. Behavior is identical to the prior in-tool transactions:
 *
 *   - advanceEntity: refuses if blocked or terminal, version-checks, applies
 *     the next pipeline state, auto-unblocks dependents on CLOSED, and runs
 *     parent-feature side-effects when a task transitions.
 *
 * Adapters (src/tools/advance.ts etc.) wrap these results in MCP message/
 * graphHints presentation — that lives at the MCP layer, not here.
 */
import { getNextState, isTerminal, getPipelinePosition, EXIT_STATE } from '../config';
import { queryOne, queryAll, execute, now, ok, err } from '../repos/base';
import { transaction } from '../db/client';
import { parseJsonArray, getTable, autoUnblock } from '../tools/pipeline-helpers';
import type { Result } from '../domain/types';

interface EntityRow {
  id: string;
  status: string;
  blocked_by: string;
  blocked_reason: string | null;
  related_to: string;
  version: number;
  feature_id?: string | null;
}

/**
 * Parent-feature side-effects for a task status change. Moved verbatim from
 * the advance MCP tool closure.
 */
function checkFeatureSideEffects(
  taskId: string,
  featureId: string,
  oldTaskStatus: string,
  newTaskStatus: string
): { featureTransition?: string; featureUnblocked?: Array<{ id: string; type: 'task' | 'feature' }> } {
  const feature = queryOne<EntityRow>(
    'SELECT id, status, blocked_by, blocked_reason, related_to, version FROM features WHERE id = ?',
    [featureId]
  );
  if (!feature) return {};

  const timestamp = now();

  if (oldTaskStatus === 'NEW' && newTaskStatus === 'ACTIVE' && feature.status === 'NEW') {
    const nextFeatureState = getNextState('feature', 'NEW');
    if (nextFeatureState === 'ACTIVE') {
      execute(
        'UPDATE features SET status = ?, version = version + 1, modified_at = ? WHERE id = ?',
        ['ACTIVE', timestamp, featureId]
      );
      return { featureTransition: `Feature auto-advanced to ACTIVE because task started.` };
    }
  }

  const siblingTasks = queryAll<{ status: string }>(
    'SELECT status FROM tasks WHERE feature_id = ?',
    [featureId]
  );
  if (siblingTasks.length === 0) return {};

  const allTerminal = siblingTasks.every(t => isTerminal('task', t.status));
  if (!allTerminal) return {};

  if (isTerminal('feature', feature.status)) return {};

  const allClosed = siblingTasks.every(t => t.status === 'CLOSED');
  const allWNI = siblingTasks.every(t => t.status === EXIT_STATE);
  const hasAtLeastOneClosed = siblingTasks.some(t => t.status === 'CLOSED');

  if (allWNI) {
    execute(
      'UPDATE features SET status = ?, version = version + 1, modified_at = ? WHERE id = ?',
      [EXIT_STATE, timestamp, featureId]
    );
    return { featureTransition: `Feature set to WILL_NOT_IMPLEMENT because all tasks were terminated.` };
  }

  if (allClosed || hasAtLeastOneClosed) {
    const closedState = 'CLOSED';
    execute(
      'UPDATE features SET status = ?, version = version + 1, modified_at = ? WHERE id = ?',
      [closedState, timestamp, featureId]
    );
    const featureUnblocked = autoUnblock(featureId);
    return {
      featureTransition: `Feature auto-closed because all tasks are in terminal states.`,
      featureUnblocked: featureUnblocked.length > 0 ? featureUnblocked : undefined,
    };
  }

  return {};
}

export interface AdvanceOutcome {
  entity: Record<string, unknown>;
  oldStatus: string;
  newStatus: string;
  pipelinePosition: string | null;
  messages: string[];
  unblockedEntities?: Array<{ id: string; type: 'task' | 'feature' }>;
  featureTransitionMsg?: string;
  featureUnblockedEntities?: Array<{ id: string; type: 'task' | 'feature' }>;
}

export function advanceEntity(params: {
  containerType: 'task' | 'feature';
  id: string;
  version: number;
}): Result<AdvanceOutcome> {
  try {
    const { containerType, id, version } = params;
    const table = getTable(containerType);

    const result = transaction(() => {
      const entity = queryOne<EntityRow>(
        `SELECT id, status, blocked_by, blocked_reason, related_to, version${containerType === 'task' ? ', feature_id' : ''} FROM ${table} WHERE id = ?`,
        [id]
      );

      if (!entity) {
        return { error: `${containerType} not found: ${id}`, code: 'NOT_FOUND' as const };
      }

      if (entity.version !== version) {
        return {
          error: `Version conflict: expected ${version}, found ${entity.version}`,
          code: 'CONFLICT' as const,
        };
      }

      if (isTerminal(containerType, entity.status)) {
        return {
          error: `Cannot advance: ${containerType} is in terminal state ${entity.status}`,
          code: 'INVALID_OPERATION' as const,
        };
      }

      const blockers = parseJsonArray(entity.blocked_by);
      if (blockers.length > 0) {
        return {
          error: `Cannot advance: ${containerType} is blocked by ${blockers.join(', ')}${entity.blocked_reason ? `. Reason: ${entity.blocked_reason}` : ''}`,
          code: 'BLOCKED' as const,
        };
      }

      const nextState = getNextState(containerType, entity.status);
      if (!nextState) {
        return {
          error: `Cannot advance: no next state from ${entity.status}`,
          code: 'INVALID_OPERATION' as const,
        };
      }

      const oldStatus = entity.status;
      const timestamp = now();

      execute(
        `UPDATE ${table} SET status = ?, version = version + 1, modified_at = ? WHERE id = ?`,
        [nextState, timestamp, id]
      );

      const messages: string[] = [];
      let unblockedEntities: Array<{ id: string; type: 'task' | 'feature' }> | undefined;
      let featureTransitionMsg: string | undefined;
      let featureUnblockedEntities: Array<{ id: string; type: 'task' | 'feature' }> | undefined;

      if (isTerminal(containerType, nextState) && nextState !== EXIT_STATE) {
        unblockedEntities = autoUnblock(id);
        if (unblockedEntities.length > 0) {
          messages.push(`Auto-unblocked ${unblockedEntities.length} dependent(s).`);
        }
      }

      if (containerType === 'task' && entity.feature_id) {
        const sideEffects = checkFeatureSideEffects(id, entity.feature_id, oldStatus, nextState);
        if (sideEffects.featureTransition) {
          featureTransitionMsg = sideEffects.featureTransition;
          messages.push(featureTransitionMsg);
        }
        if (sideEffects.featureUnblocked) {
          featureUnblockedEntities = sideEffects.featureUnblocked;
          messages.push(`Feature auto-unblocked ${featureUnblockedEntities.length} dependent(s).`);
        }
      }

      const updated = queryOne<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE id = ?`,
        [id]
      );

      return {
        success: true as const,
        entity: updated!,
        oldStatus,
        newStatus: nextState,
        pipelinePosition: getPipelinePosition(containerType, nextState),
        messages,
        unblockedEntities,
        featureTransitionMsg,
        featureUnblockedEntities,
      };
    });

    if ('error' in result) {
      return err(result.error, result.code);
    }

    return ok({
      entity: result.entity,
      oldStatus: result.oldStatus,
      newStatus: result.newStatus,
      pipelinePosition: result.pipelinePosition,
      messages: result.messages,
      unblockedEntities: result.unblockedEntities,
      featureTransitionMsg: result.featureTransitionMsg,
      featureUnblockedEntities: result.featureUnblockedEntities,
    });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}
