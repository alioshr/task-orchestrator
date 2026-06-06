// composeStory — the core planning macro (Phase 1 spike, Task 1.4).
//
// WHY this exists: the legacy MCP choreography needed ~50+ round-trips to plan a
// story (create feature, create each task, apply each template, fill each
// section, wire each dependency, individually). composeStory collapses that into
// ONE call that creates a feature + N tasks + their template sections (filled
// from the input) + the BLOCKS dependencies — with strict validation.
//
// It returns a typed discriminated-union result. HTTP status mapping
// (code -> 200/422/500) is Task 1.5's job, NOT this module's.
//
// ---------------------------------------------------------------------------
// THE CRUX — two phases: pure validation, then ONE atomic write transaction
// ---------------------------------------------------------------------------
// History: the spike originally could NOT wrap the writes in a single
// transaction — repos/tasks.ts createTask ran raw `db.run('BEGIN TRANSACTION')`,
// which throws `cannot start a transaction within a transaction` inside any
// open txn, so composeStory fell back to best-effort compensation. That is
// FIXED: the repos now use SAVEPOINTs (see db/client.ts savepoint helpers), so
// nested repo writes compose under one outer transaction(). composeStory is now
// truly ACID.
//
//   Phase A — PURE validation, ZERO writes. It lives in
//   src/compose/validate-story.ts (validateAndPlan), a module that provably
//   imports NO BE write symbol (only read-only resolveTemplate + pure types).
//   Because nothing is ever written there, EVERY Phase-A failure is atomic BY
//   CONSTRUCTION (zero rows ever existed) — guaranteed by the module boundary.
//
//   Phase B — writes, reached ONLY when Phase A fully passed, ALL inside one
//   transaction(): createFeature -> applyTemplate -> fill feature sections ->
//   per task createTask -> applyTemplate -> fill -> wire dependencies
//   (addBlockedBy). A Phase-B failure is NOT validation (all validation passed
//   in A); it indicates an unexpected internal BE fault (e.g. a write-time SQL
//   constraint Phase A cannot see) OR an addBlockedBy {success:false}. On ANY
//   Phase-B failure we throw, transaction() rolls back the entire story
//   atomically, and composeStory returns code:'INTERNAL'. No compensation path
//   exists (and none can silently fail) because the transaction owns rollback.
//
// Reuse, don't reinvent: Phase A is validate-story.ts (validateAndPlan, which
// reuses resolveTemplate); dependency field-write is src/compose/deps.ts
// (addBlockedBy, which NEVER throws and returns a typed result). composeStory
// does NOT call ensureDefaultTemplates() itself — server startup does that
// (Task 1.5); tests arrange by calling it first. The typed-result + tagged
// internal-failure style mirrors src/compose/ensure-defaults.ts.

import { transaction } from '../db/client';
import { createFeature } from '../repos/features';
import { createTask } from '../repos/tasks';
import { applyTemplate } from '../repos/templates';
import {
  getSections,
  updateSectionText,
} from '../repos/sections';
import {
  EntityType,
  Priority,
} from '../domain/types';
import type { Section, Task } from '../domain/types';
import { addBlockedBy } from './deps';
import { validateAndPlan } from './validate-story';
import type {
  ComposeStoryInput,
  ComposeStoryResult,
  SectionsLeftEmpty,
} from './types';

// Re-export the public contract so existing importers (tests, Task 1.5) keep
// `import { ... } from '../../src/compose/story'` working unchanged.
export type {
  ComposeStoryInput,
  ComposeStoryResult,
  ComposeStorySuccess,
  ComposeStoryFailure,
  ComposeStoryFailureCode,
  ComposeStoryFailureDetails,
  ComposeStoryValidationFailure,
  ComposeStoryInternalFailure,
  SectionsLeftEmpty,
} from './types';

// ---------------------------------------------------------------------------
// Phase B helper
// ---------------------------------------------------------------------------

// Phase B: apply the resolved template to a freshly created entity, then write
// every validated fill into the matching created Section by title. Throws on
// any unexpected BE fault so composeStory's Phase-B try/catch compensates.
function applyAndFill(
  templateId: string,
  entityType: EntityType.FEATURE | EntityType.TASK,
  entityId: string,
  fills: Record<string, string>
): void {
  const applied = applyTemplate(templateId, entityType, entityId);
  if (!applied.success) {
    throw new Error(`applyTemplate failed: ${applied.error}`);
  }

  const got = getSections(entityId, entityType);
  if (!got.success) {
    throw new Error(`getSections failed: ${got.error}`);
  }
  // Load-bearing invariant: template section titles are UNIQUE per template
  // (ensureDefaultTemplates guarantees it; Phase A's allowed-set / required-set
  // checks rely on title uniqueness too). applyTemplate therefore creates one
  // section per distinct title, so this title->Section map is lossless. Were a
  // template ever to hold two sections with the same title, this Map would
  // silently last-write-wins (only the higher-ordinal section would be
  // fillable) — that scenario is precluded upstream, not handled here.
  const createdByTitle = new Map<string, Section>(
    got.data.map((s) => [s.title, s])
  );

  for (const [title, content] of Object.entries(fills)) {
    const section = createdByTitle.get(title);
    if (!section) {
      // Phase A already proved every fill title exists in the template; a miss
      // here means applyTemplate did not create it — an unexpected BE fault.
      throw new Error(`section "${title}" was not created by applyTemplate`);
    }
    const written = updateSectionText(section.id, content, section.version);
    if (!written.success) {
      throw new Error(
        `updateSectionText failed for "${title}": ${written.error}`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// composeStory
// ---------------------------------------------------------------------------

export function composeStory(input: ComposeStoryInput): ComposeStoryResult {
  // =====================================================================
  // PHASE A — PURE validation + planning. ZERO writes (structurally
  // guaranteed: validate-story.ts imports no BE write symbol). Every
  // failure here is atomic by construction (no entity has been created).
  // =====================================================================
  const v = validateAndPlan(input);
  if (!v.ok) return v.failure;
  const plan = v.plan;

  // =====================================================================
  // PHASE B — writes. Reached ONLY because Phase A fully passed. Every write
  // runs inside ONE transaction(): a mid-Phase-B BE fault (a write-time SQL
  // constraint Phase A cannot see, or an addBlockedBy {success:false}) throws,
  // and transaction() rolls the ENTIRE story back atomically — no orphaned
  // feature/tasks/sections, no compensation to fail. This is true write-phase
  // ACID, enabled by the repo savepoint conversion (raw `BEGIN TRANSACTION` →
  // SAVEPOINT) so nested repo writes compose under one outer transaction.
  // =====================================================================

  try {
    return transaction<ComposeStoryResult>(() => {
      const createdFeature = createFeature({
        projectId: input.projectId,
        name: input.story.name,
        summary: input.story.summary,
        // The BE stores the string and types it as Priority on read.
        priority: input.story.priority as Priority,
      });
      if (!createdFeature.success) {
        throw new Error(`createFeature failed: ${createdFeature.error}`);
      }
      const feature = createdFeature.data;

      applyAndFill(
        plan.feature.templateId,
        EntityType.FEATURE,
        feature.id,
        plan.feature.fills
      );

      const createdTasks: Task[] = [];
      for (let i = 0; i < input.tasks.length; i++) {
        const taskInput = input.tasks[i]!;
        const createdTask = createTask({
          featureId: feature.id,
          title: taskInput.title,
          summary: taskInput.summary,
          priority: taskInput.priority as Priority,
          complexity: taskInput.complexity,
        });
        if (!createdTask.success) {
          throw new Error(`createTask[${i}] failed: ${createdTask.error}`);
        }
        const task = createdTask.data;
        createdTasks.push(task);

        applyAndFill(
          plan.tasks[i]!.templateId,
          EntityType.TASK,
          task.id,
          plan.tasks[i]!.fills
        );
      }

      // Wire dependencies (Decision 4): {fromTaskIndex:A, toTaskIndex:B} means
      // A blocks B -> addBlockedBy(blocker=A.id, blocked=B.id). addBlockedBy
      // NEVER throws; a {success:false} is a Phase-B fault -> throw to roll back.
      for (const dep of input.dependencies ?? []) {
        const blocker = createdTasks[dep.fromTaskIndex]!;
        const blocked = createdTasks[dep.toTaskIndex]!;
        const linked = addBlockedBy({
          blockerTaskId: blocker.id,
          blockedTaskId: blocked.id,
        });
        if (!linked.success) {
          throw new Error(
            `addBlockedBy ${dep.fromTaskIndex}->${dep.toTaskIndex} failed: ${linked.error}`
          );
        }
      }

      const sectionsLeftEmpty: SectionsLeftEmpty = {
        feature: plan.feature.leftEmpty,
        task: {},
      };
      for (let i = 0; i < plan.tasks.length; i++) {
        sectionsLeftEmpty.task[String(i)] = plan.tasks[i]!.leftEmpty;
      }

      return {
        success: true,
        data: {
          feature,
          tasks: createdTasks,
          templateIdsUsed: plan.templateIdsUsed,
          sectionsLeftEmpty,
        },
      };
    });
  } catch (error) {
    // transaction() already rolled back every Phase-B write before re-throwing,
    // so there is nothing to compensate — just report the fault.
    return {
      success: false,
      code: 'INTERNAL',
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
