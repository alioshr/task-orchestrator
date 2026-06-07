/**
 * Lifecycle orchestration services, composed by the HTTP agent endpoints
 * (src/agent/lifecycle.ts).
 *
 *   - advanceEntity: refuses if blocked or terminal, version-checks, applies
 *     the next pipeline state, auto-unblocks dependents on CLOSED, and runs
 *     parent-feature side-effects when a task transitions.
 */
import { getNextState, getPrevState, isTerminal, getPipelinePosition, isValidState, EXIT_STATE } from '../config';
import { queryOne, queryAll, execute, now, ok, err } from '../repos/base';
import { transaction } from '../db/client';
import { parseJsonArray, getTable, autoUnblock, findAffectedDependents } from './pipeline-helpers';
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
): {
  featureTransition?: string;
  featureUnblocked?: Array<{ id: string; type: 'task' | 'feature' }>;
  featureAffectedDependents?: Array<{ id: string; type: 'task' | 'feature' }>;
} {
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
    // The feature is now terminal-without-unblocking too: surface ITS dependents
    // so they can be reassessed (mirrors the directly-terminated entity).
    const featureAffectedDependents = findAffectedDependents(featureId);
    return {
      featureTransition: `Feature set to WILL_NOT_IMPLEMENT because all tasks were terminated.`,
      featureAffectedDependents: featureAffectedDependents.length > 0 ? featureAffectedDependents : undefined,
    };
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

interface TransitionSideEffects {
  messages: string[];
  unblockedEntities?: Array<{ id: string; type: 'task' | 'feature' }>;
  featureTransitionMsg?: string;
  featureUnblockedEntities?: Array<{ id: string; type: 'task' | 'feature' }>;
  // Dependents left stranded by a transition into the exit state (WILL_NOT_IMPLEMENT):
  // terminate deliberately does NOT auto-unblock them, so they are reported for a
  // human to manually reassess. Includes the parent feature's dependents when the
  // cascade rolls it to WNI as well.
  affectedDependents?: Array<{ id: string; type: 'task' | 'feature' }>;
}

/**
 * The side-effect core SHARED by advanceEntity (forward one step) and
 * moveEntity (freeform human move). Run AFTER the status UPDATE, inside the
 * same transaction: on reaching a non-exit terminal state, auto-unblock
 * dependents; for a task with a parent feature, run the feature roll-up. Both
 * callers go through here so a human move behaves exactly like an agent advance
 * — the logic is extracted, never forked.
 */
function applyTransitionSideEffects(
  containerType: 'task' | 'feature',
  id: string,
  featureId: string | null | undefined,
  oldStatus: string,
  newStatus: string
): TransitionSideEffects {
  const messages: string[] = [];
  let unblockedEntities: Array<{ id: string; type: 'task' | 'feature' }> | undefined;
  let featureTransitionMsg: string | undefined;
  let featureUnblockedEntities: Array<{ id: string; type: 'task' | 'feature' }> | undefined;
  const affectedDependents: Array<{ id: string; type: 'task' | 'feature' }> = [];

  if (isTerminal(containerType, newStatus) && newStatus !== EXIT_STATE) {
    unblockedEntities = autoUnblock(id);
    if (unblockedEntities.length > 0) {
      messages.push(`Auto-unblocked ${unblockedEntities.length} dependent(s).`);
    }
  }

  // Terminating (-> WILL_NOT_IMPLEMENT) does NOT auto-unblock dependents; report
  // them so the human can reassess (unblock or terminate them too).
  if (newStatus === EXIT_STATE) {
    affectedDependents.push(...findAffectedDependents(id));
  }

  if (containerType === 'task' && featureId) {
    const sideEffects = checkFeatureSideEffects(id, featureId, oldStatus, newStatus);
    if (sideEffects.featureTransition) {
      featureTransitionMsg = sideEffects.featureTransition;
      messages.push(featureTransitionMsg);
    }
    if (sideEffects.featureUnblocked) {
      featureUnblockedEntities = sideEffects.featureUnblocked;
      messages.push(`Feature auto-unblocked ${featureUnblockedEntities.length} dependent(s).`);
    }
    if (sideEffects.featureAffectedDependents) {
      affectedDependents.push(...sideEffects.featureAffectedDependents);
    }
  }

  if (affectedDependents.length > 0) {
    messages.push(`${affectedDependents.length} dependent(s) still blocked — reassess.`);
  }

  return {
    messages,
    unblockedEntities,
    featureTransitionMsg,
    featureUnblockedEntities,
    affectedDependents: affectedDependents.length > 0 ? affectedDependents : undefined,
  };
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
  affectedDependents?: Array<{ id: string; type: 'task' | 'feature' }>;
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

      const sideEffects = applyTransitionSideEffects(
        containerType,
        id,
        entity.feature_id,
        oldStatus,
        nextState
      );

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
        messages: sideEffects.messages,
        unblockedEntities: sideEffects.unblockedEntities,
        featureTransitionMsg: sideEffects.featureTransitionMsg,
        featureUnblockedEntities: sideEffects.featureUnblockedEntities,
        affectedDependents: sideEffects.affectedDependents,
      };
    });

    if ('error' in result) {
      return err(result.error!, result.code);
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
      affectedDependents: result.affectedDependents,
    });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}

// ============================================================================
// revertEntity — step a task/feature one pipeline state backward.
// ============================================================================

/**
 * The guarded inverse of advanceEntity: move one step back along the configured
 * pipeline via getPrevState. Refuses from a terminal state (CLOSED / WNI — reopen
 * those with the freeform moveEntity instead) and from the first pipeline state.
 * Version-checked; runs the SAME side-effect core so a revert behaves consistently
 * with advance/move (the backward target is never terminal, so it is effectively
 * a no-op there). Pipeline-aware, so it works for configured longer pipelines that
 * the TUI's fixed quick-move keys can't express.
 */
export function revertEntity(params: {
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
          error: `Cannot revert: ${containerType} is in terminal state ${entity.status}`,
          code: 'INVALID_OPERATION' as const,
        };
      }

      const prevState = getPrevState(containerType, entity.status);
      if (!prevState) {
        return {
          error: `Cannot revert: ${containerType} is at the first pipeline state ${entity.status}`,
          code: 'INVALID_OPERATION' as const,
        };
      }

      const oldStatus = entity.status;
      const timestamp = now();

      execute(
        `UPDATE ${table} SET status = ?, version = version + 1, modified_at = ? WHERE id = ?`,
        [prevState, timestamp, id]
      );

      const sideEffects = applyTransitionSideEffects(
        containerType,
        id,
        entity.feature_id,
        oldStatus,
        prevState
      );

      const updated = queryOne<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE id = ?`,
        [id]
      );

      return {
        success: true as const,
        entity: updated!,
        oldStatus,
        newStatus: prevState,
        pipelinePosition: getPipelinePosition(containerType, prevState),
        messages: sideEffects.messages,
        unblockedEntities: sideEffects.unblockedEntities,
        featureTransitionMsg: sideEffects.featureTransitionMsg,
        featureUnblockedEntities: sideEffects.featureUnblockedEntities,
        affectedDependents: sideEffects.affectedDependents,
      };
    });

    if ('error' in result) {
      return err(result.error!, result.code);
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
      affectedDependents: result.affectedDependents,
    });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}

// ============================================================================
// moveEntity — the human (TUI/GUI) freeform transition.
// ============================================================================

/**
 * Unlike advanceEntity, moveEntity has NO forward-only / terminal / blocked
 * guards: a person can move a card to ANY valid state — skip steps, reopen a
 * terminal one, or move it while blocked (an explicit human override). It still
 * version-checks and runs the SAME side-effect core (applyTransitionSideEffects),
 * so a human move auto-unblocks dependents and rolls the parent feature up
 * exactly like an agent advance. A move to the current state is an idempotent
 * no-op (no write, no side effects).
 */
export function moveEntity(params: {
  containerType: 'task' | 'feature';
  id: string;
  version: number;
  targetStatus: string;
}): Result<AdvanceOutcome> {
  try {
    const { containerType, id, version, targetStatus } = params;
    const table = getTable(containerType);

    if (!isValidState(containerType, targetStatus)) {
      return err(
        `Invalid target state '${targetStatus}' for ${containerType}`,
        'VALIDATION_ERROR'
      );
    }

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

      const oldStatus = entity.status;

      // Idempotent no-op: moving to the current state writes nothing.
      if (oldStatus === targetStatus) {
        const same = queryOne<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
        return {
          success: true as const,
          entity: same!,
          oldStatus,
          newStatus: targetStatus,
          pipelinePosition: getPipelinePosition(containerType, targetStatus),
          messages: [] as string[],
          unblockedEntities: undefined,
          featureTransitionMsg: undefined,
          featureUnblockedEntities: undefined,
          affectedDependents: undefined,
        };
      }

      const timestamp = now();
      execute(
        `UPDATE ${table} SET status = ?, version = version + 1, modified_at = ? WHERE id = ?`,
        [targetStatus, timestamp, id]
      );

      const sideEffects = applyTransitionSideEffects(
        containerType,
        id,
        entity.feature_id,
        oldStatus,
        targetStatus
      );

      const updated = queryOne<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = ?`, [id]);

      return {
        success: true as const,
        entity: updated!,
        oldStatus,
        newStatus: targetStatus,
        pipelinePosition: getPipelinePosition(containerType, targetStatus),
        messages: sideEffects.messages,
        unblockedEntities: sideEffects.unblockedEntities,
        featureTransitionMsg: sideEffects.featureTransitionMsg,
        featureUnblockedEntities: sideEffects.featureUnblockedEntities,
        affectedDependents: sideEffects.affectedDependents,
      };
    });

    if ('error' in result) {
      return err(result.error!, result.code);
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
      affectedDependents: result.affectedDependents,
    });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}

// ============================================================================
// blockEntity — moved verbatim from the block MCP tool closure.
// ============================================================================

const DASHLESS_UUID_REGEX = /^[0-9a-f]{32}$/i;

function isValidDashlessUuid(s: string): boolean {
  return DASHLESS_UUID_REGEX.test(s);
}

function validateBlockedByInput(
  blockedBy: unknown,
  blockedReason: string | undefined
): { blockers: string[]; isNoOp: boolean } {
  if (blockedBy === 'NO_OP') {
    if (!blockedReason?.trim()) {
      throw new Error('blockedReason is required when blockedBy is NO_OP');
    }
    return { blockers: ['NO_OP'], isNoOp: true };
  }

  if (Array.isArray(blockedBy)) {
    if (blockedBy.length === 0) {
      throw new Error('blockedBy array must not be empty. Use unblock to remove blockers.');
    }

    const normalized: string[] = [];
    for (const item of blockedBy) {
      if (typeof item !== 'string') {
        throw new Error(`Invalid blockedBy item: expected UUID string, got ${typeof item}`);
      }
      const clean = item.replace(/-/g, '').toLowerCase();
      if (!isValidDashlessUuid(clean)) {
        throw new Error(`Invalid UUID in blockedBy: ${item}`);
      }
      normalized.push(clean);
    }
    return { blockers: normalized, isNoOp: false };
  }

  throw new Error('blockedBy must be an array of UUIDs or the string "NO_OP"');
}

export interface BlockOutcome {
  entity: Record<string, unknown>;
  addedBlockers: string[];
  totalBlockers: string[];
}

export function blockEntity(params: {
  containerType: 'task' | 'feature';
  id: string;
  version: number;
  blockedBy: string[] | 'NO_OP';
  blockedReason?: string;
}): Result<BlockOutcome> {
  const { containerType, id, version, blockedBy, blockedReason } = params;
  const table = getTable(containerType);

  // Input validation throws are semantically VALIDATION_ERROR; isolate them
  // so the outer catch can map other (DB/internal) throws to INTERNAL_ERROR.
  let validated: { blockers: string[]; isNoOp: boolean };
  try {
    validated = validateBlockedByInput(blockedBy, blockedReason);
  } catch (error: any) {
    return err(error?.message || 'Invalid input', 'VALIDATION_ERROR');
  }
  const { blockers: newBlockers, isNoOp } = validated;

  try {

    const result = transaction(() => {
      const entity = queryOne<EntityRow>(
        `SELECT id, status, blocked_by, blocked_reason, related_to, version FROM ${table} WHERE id = ?`,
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
          error: `Cannot block: ${containerType} is in terminal state ${entity.status}`,
          code: 'INVALID_OPERATION' as const,
        };
      }

      if (!isNoOp) {
        for (const blockerId of newBlockers) {
          const taskRow = queryOne<{ id: string; status: string }>(
            'SELECT id, status FROM tasks WHERE id = ?',
            [blockerId]
          );
          const featureRow = queryOne<{ id: string; status: string }>(
            'SELECT id, status FROM features WHERE id = ?',
            [blockerId]
          );

          const blockerEntity = taskRow || featureRow;
          if (!blockerEntity) {
            return { error: `Blocker entity not found: ${blockerId}`, code: 'VALIDATION_ERROR' as const };
          }
          const blockerType = taskRow ? 'task' : 'feature';
          if (isTerminal(blockerType, blockerEntity.status)) {
            return {
              error: `Cannot use ${blockerId} as blocker: it is in terminal state ${blockerEntity.status}`,
              code: 'VALIDATION_ERROR' as const,
            };
          }
        }
      }

      const existingBlockers = parseJsonArray(entity.blocked_by);
      const mergedSet = new Set([...existingBlockers, ...newBlockers]);
      const merged = Array.from(mergedSet);

      const timestamp = now();
      const newReason = blockedReason?.trim() || entity.blocked_reason;

      execute(
        `UPDATE ${table} SET blocked_by = ?, blocked_reason = ?, version = version + 1, modified_at = ? WHERE id = ?`,
        [JSON.stringify(merged), newReason, timestamp, id]
      );

      const updated = queryOne<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE id = ?`,
        [id]
      );

      return {
        success: true as const,
        entity: updated!,
        addedBlockers: newBlockers.filter(b => !existingBlockers.includes(b)),
        totalBlockers: merged,
      };
    });

    if ('error' in result) {
      return err(result.error!, result.code);
    }

    return ok({
      entity: result.entity,
      addedBlockers: result.addedBlockers,
      totalBlockers: result.totalBlockers,
    });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}

// ============================================================================
// unblockEntity — moved verbatim from the unblock MCP tool closure.
// ============================================================================

function normalizeUnblockInput(blockedBy: unknown): string[] {
  if (blockedBy === 'NO_OP') return ['NO_OP'];
  if (Array.isArray(blockedBy)) {
    return blockedBy.map(item => {
      if (typeof item !== 'string') {
        throw new Error(`Invalid blockedBy item: expected string, got ${typeof item}`);
      }
      return item.replace(/-/g, '').toLowerCase();
    });
  }
  throw new Error('blockedBy must be an array of UUIDs or the string "NO_OP"');
}

export interface UnblockOutcome {
  entity: Record<string, unknown>;
  removedBlockers: string[];
  remainingBlockers: string[];
  isFullyUnblocked: boolean;
}

export function unblockEntity(params: {
  containerType: 'task' | 'feature';
  id: string;
  version: number;
  blockedBy: string[] | 'NO_OP';
}): Result<UnblockOutcome> {
  const { containerType, id, version, blockedBy } = params;
  const table = getTable(containerType);

  let toRemove: string[];
  try {
    toRemove = normalizeUnblockInput(blockedBy);
  } catch (error: any) {
    return err(error?.message || 'Invalid input', 'VALIDATION_ERROR');
  }

  try {

    const result = transaction(() => {
      const entity = queryOne<EntityRow>(
        `SELECT id, status, blocked_by, blocked_reason, related_to, version FROM ${table} WHERE id = ?`,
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

      const existingBlockers = parseJsonArray(entity.blocked_by);
      const remaining = existingBlockers.filter(b => !toRemove.includes(b));
      const removed = existingBlockers.filter(b => toRemove.includes(b));

      const clearReason = !remaining.includes('NO_OP');
      const newReason = clearReason ? null : entity.blocked_reason;

      const timestamp = now();
      execute(
        `UPDATE ${table} SET blocked_by = ?, blocked_reason = ?, version = version + 1, modified_at = ? WHERE id = ?`,
        [JSON.stringify(remaining), newReason, timestamp, id]
      );

      const updated = queryOne<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE id = ?`,
        [id]
      );

      return {
        success: true as const,
        entity: updated!,
        removedBlockers: removed,
        remainingBlockers: remaining,
        isFullyUnblocked: remaining.length === 0,
      };
    });

    if ('error' in result) {
      return err(result.error!, result.code);
    }

    return ok({
      entity: result.entity,
      removedBlockers: result.removedBlockers,
      remainingBlockers: result.remainingBlockers,
      isFullyUnblocked: result.isFullyUnblocked,
    });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}
