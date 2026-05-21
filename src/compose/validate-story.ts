// Phase A — PURE compose-story validation + planning (Phase 1 spike, Task 1.4).
//
// FIX #1 (structural Phase-A purity): previously Phase A and Phase B lived in
// ONE function and "Phase A writes nothing" was guaranteed only by reading
// order. This module makes that purity STRUCTURAL: it imports ONLY the
// read-only `resolveTemplate` helper plus the pure shared contract types.
//
// It MUST NOT import any BE write symbol — no createFeature / createTask /
// applyTemplate / updateSectionText / deleteFeature, and no addBlockedBy.
// `validateAndPlan` performs every input / template / section / dependency
// check and returns a fully-validated, write-ready StoryPlan (consumed by
// story.ts Phase B) or a typed failure. Because nothing is ever written here,
// EVERY Phase-A failure is atomic by construction (zero rows ever existed).
//
// resolveTemplate (src/compose/templates.ts) is strictly READ-ONLY: it returns
// the template's section defs (titles + isRequired) without applyTemplate, so
// unknown/required-section validation is fully possible WITHOUT any write.

import { EntityType } from '../domain/types';
import type { TemplateSection } from '../domain/types';
import { resolveTemplate } from './templates';
import type {
  ComposeStoryInput,
  ComposeStoryFailure,
  ComposeStoryFailureCode,
  ComposeStoryFailureDetails,
  ComposeStoryValidationFailure,
  EntityPlan,
  StoryPlan,
} from './types';

export type ValidateStoryResult =
  | { ok: true; plan: StoryPlan }
  | { ok: false; failure: ComposeStoryFailure };

// ---------------------------------------------------------------------------
// Helpers (all pure — no writes)
// ---------------------------------------------------------------------------

type UnknownRecord = Record<string, unknown>;

const VALID_PRIORITIES = new Set(['HIGH', 'MEDIUM', 'LOW']);

function isObject(v: unknown): v is UnknownRecord {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isBlank(v: unknown): boolean {
  return typeof v !== 'string' || v.trim().length === 0;
}

function fail(
  code: ComposeStoryFailureCode,
  error: string,
  details?: ComposeStoryFailureDetails
): ComposeStoryValidationFailure {
  return details ? { success: false, code, error, details } : { success: false, code, error };
}

function requireSections(
  value: unknown,
  path: string,
  details: ComposeStoryFailureDetails
): { ok: true; sections: Record<string, string> } | { ok: false; failure: ComposeStoryValidationFailure } {
  if (value === undefined || value === null) {
    return { ok: true, sections: {} };
  }
  if (!isObject(value)) {
    return {
      ok: false,
      failure: fail('MISSING_FIELD', `${path} must be an object`, details),
    };
  }

  const sections: Record<string, string> = {};
  for (const [title, content] of Object.entries(value)) {
    if (typeof content !== 'string') {
      return {
        ok: false,
        failure: fail(
          'MISSING_FIELD',
          `${path}.${JSON.stringify(title)} must be a string`,
          details
        ),
      };
    }
    sections[title] = content;
  }
  return { ok: true, sections };
}

function validatePriority(
  value: unknown,
  path: string,
  details: ComposeStoryFailureDetails
): ComposeStoryValidationFailure | undefined {
  if (isBlank(value)) {
    return fail('MISSING_FIELD', `${path} is required`, details);
  }
  if (typeof value !== 'string' || !VALID_PRIORITIES.has(value)) {
    return fail(
      'MISSING_FIELD',
      `${path} must be one of HIGH, MEDIUM, LOW`,
      details
    );
  }
  return undefined;
}

/**
 * Phase A section validation for ONE entity, purely against its resolved
 * template's READ-ONLY section defs (no writes, no applyTemplate):
 *   - any provided title not in the template -> UNKNOWN_SECTION
 *   - any required section missing/whitespace-only -> MISSING_REQUIRED_SECTION
 *   - any optional section not provided (or blank) -> recorded in leftEmpty
 * Returns either the validated fill plan or a typed validation failure.
 */
function planSections(
  templateId: string,
  templateSections: TemplateSection[],
  provided: Record<string, string>,
  entity: 'feature' | 'task',
  taskIndex?: number
): { ok: true; plan: EntityPlan } | { ok: false; failure: ComposeStoryValidationFailure } {
  const allowedSectionTitles = templateSections.map((s) => s.title);
  const allowed = new Set(allowedSectionTitles);

  const unknownSectionKeys = Object.keys(provided).filter(
    (title) => !allowed.has(title)
  );
  if (unknownSectionKeys.length > 0) {
    return {
      ok: false,
      failure: fail(
        'UNKNOWN_SECTION',
        `Unknown section title(s) for ${entity}: ${unknownSectionKeys.join(', ')}`,
        { entity, taskIndex, unknownSectionKeys, allowedSectionTitles }
      ),
    };
  }

  const missingRequiredSections = templateSections
    .filter((s) => s.isRequired && isBlank(provided[s.title]))
    .map((s) => s.title);
  if (missingRequiredSections.length > 0) {
    return {
      ok: false,
      failure: fail(
        'MISSING_REQUIRED_SECTION',
        `Missing required section(s) for ${entity}: ${missingRequiredSections.join(', ')}`,
        { entity, taskIndex, missingRequiredSections }
      ),
    };
  }

  // Only non-blank provided titles are actually written; a blank optional is
  // treated as "left empty" (template default content stays).
  const fills: Record<string, string> = {};
  for (const s of templateSections) {
    const value = provided[s.title];
    if (value !== undefined && !isBlank(value)) {
      fills[s.title] = value;
    }
  }
  const leftEmpty = templateSections
    .filter((s) => !(s.title in fills))
    .map((s) => s.title);

  return { ok: true, plan: { templateId, fills, leftEmpty } };
}

// ---------------------------------------------------------------------------
// validateAndPlan — the whole of Phase A
// ---------------------------------------------------------------------------

export function validateAndPlan(input: ComposeStoryInput): ValidateStoryResult {
  const root = input as unknown as UnknownRecord;
  if (!isObject(root)) {
    return { ok: false, failure: fail('MISSING_FIELD', 'input must be an object') };
  }

  // 1. Required input fields and runtime-safe body shape. `composeStory` may be
  // called by the HTTP layer with untrusted JSON already cast to the contract
  // type, so Phase A must reject wrong runtime types instead of throwing.
  if (isBlank(root.projectId)) {
    return { ok: false, failure: fail('MISSING_FIELD', 'projectId is required') };
  }
  if (!isObject(root.story)) {
    return {
      ok: false,
      failure: fail('MISSING_FIELD', 'story must be an object', { entity: 'feature' }),
    };
  }
  const story = root.story;
  if (isBlank(story.name)) {
    return {
      ok: false,
      failure: fail('MISSING_FIELD', 'story.name is required', { entity: 'feature' }),
    };
  }
  if (isBlank(story.summary)) {
    return {
      ok: false,
      failure: fail('MISSING_FIELD', 'story.summary is required', { entity: 'feature' }),
    };
  }
  const storyPriorityFailure = validatePriority(story.priority, 'story.priority', {
    entity: 'feature',
  });
  if (storyPriorityFailure) {
    return {
      ok: false,
      failure: storyPriorityFailure,
    };
  }
  const storySections = requireSections(story.sections, 'story.sections', {
    entity: 'feature',
  });
  if (!storySections.ok) return { ok: false, failure: storySections.failure };

  if (!Array.isArray(root.tasks) || root.tasks.length === 0) {
    return {
      ok: false,
      failure: fail('MISSING_FIELD', 'at least one task is required'),
    };
  }
  const tasks = root.tasks;
  const taskSections: Record<string, string>[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (!isObject(t)) {
      return {
        ok: false,
        failure: fail('MISSING_FIELD', `tasks[${i}] must be an object`, {
          entity: 'task',
          taskIndex: i,
        }),
      };
    }
    if (isBlank(t.title)) {
      return {
        ok: false,
        failure: fail('MISSING_FIELD', `tasks[${i}].title is required`, {
          entity: 'task',
          taskIndex: i,
        }),
      };
    }
    if (isBlank(t.summary)) {
      return {
        ok: false,
        failure: fail('MISSING_FIELD', `tasks[${i}].summary is required`, {
          entity: 'task',
          taskIndex: i,
        }),
      };
    }
    const taskPriorityFailure = validatePriority(t.priority, `tasks[${i}].priority`, {
      entity: 'task',
      taskIndex: i,
    });
    if (taskPriorityFailure) {
      return {
        ok: false,
        failure: taskPriorityFailure,
      };
    }
    if (
      typeof t.complexity !== 'number' ||
      !Number.isInteger(t.complexity) ||
      t.complexity < 1 ||
      t.complexity > 10
    ) {
      return {
        ok: false,
        failure: fail(
          'MISSING_FIELD',
          `tasks[${i}].complexity must be an integer between 1 and 10`,
          { entity: 'task', taskIndex: i }
        ),
      };
    }
    const sections = requireSections(t.sections, `tasks[${i}].sections`, {
      entity: 'task',
      taskIndex: i,
    });
    if (!sections.ok) return { ok: false, failure: sections.failure };
    taskSections.push(sections.sections);
  }

  let featureTemplateId: string | undefined;
  let taskTemplateId: string | undefined;
  if (root.templateIds !== undefined) {
    if (!isObject(root.templateIds)) {
      return {
        ok: false,
        failure: fail('MISSING_FIELD', 'templateIds must be an object'),
      };
    }
    if (
      root.templateIds.feature !== undefined &&
      typeof root.templateIds.feature !== 'string'
    ) {
      return {
        ok: false,
        failure: fail('MISSING_FIELD', 'templateIds.feature must be a string', {
          entity: 'feature',
        }),
      };
    }
    if (
      root.templateIds.task !== undefined &&
      typeof root.templateIds.task !== 'string'
    ) {
      return {
        ok: false,
        failure: fail('MISSING_FIELD', 'templateIds.task must be a string', {
          entity: 'task',
        }),
      };
    }
    featureTemplateId = root.templateIds.feature;
    taskTemplateId = root.templateIds.task;
  }

  // 2. Resolve templates (read-only). Any reason -> BAD_TEMPLATE.
  const featureRes = resolveTemplate({
    targetEntityType: EntityType.FEATURE,
    templateId: featureTemplateId,
  });
  if (!featureRes.success) {
    return {
      ok: false,
      failure: fail(
        'BAD_TEMPLATE',
        `feature template resolution failed (${featureRes.reason}): ${featureRes.error}`,
        { entity: 'feature' }
      ),
    };
  }
  const taskRes = resolveTemplate({
    targetEntityType: EntityType.TASK,
    templateId: taskTemplateId,
  });
  if (!taskRes.success) {
    return {
      ok: false,
      failure: fail(
        'BAD_TEMPLATE',
        `task template resolution failed (${taskRes.reason}): ${taskRes.error}`,
        { entity: 'task' }
      ),
    };
  }

  // 3. Section validation for the feature AND every task (read-only).
  const featurePlanned = planSections(
    featureRes.templateId,
    featureRes.sections,
    storySections.sections,
    'feature'
  );
  if (!featurePlanned.ok) return { ok: false, failure: featurePlanned.failure };

  const taskPlans: EntityPlan[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const planned = planSections(
      taskRes.templateId,
      taskRes.sections,
      taskSections[i]!,
      'task',
      i
    );
    if (!planned.ok) return { ok: false, failure: planned.failure };
    taskPlans.push(planned.plan);
  }

  // 4. Dependencies structurally valid (read-only). These three faults are
  //    STRUCTURAL — they are not absent required fields — so they return
  //    INVALID_DEPENDENCY (Task 1.5 maps it to 422, like MISSING_FIELD).
  const taskCount = tasks.length;
  const inRange = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < taskCount;
  const dependencies = root.dependencies;
  if (dependencies !== undefined && !Array.isArray(dependencies)) {
    return {
      ok: false,
      failure: fail('MISSING_FIELD', 'dependencies must be an array when present'),
    };
  }
  for (let i = 0; i < (dependencies ?? []).length; i++) {
    const dep = dependencies![i];
    if (!isObject(dep)) {
      return {
        ok: false,
        failure: fail('INVALID_DEPENDENCY', `dependencies[${i}] must be an object`),
      };
    }
    if (dep.type !== 'BLOCKS') {
      return {
        ok: false,
        failure: fail(
          'INVALID_DEPENDENCY',
          `dependency type must be 'BLOCKS', got '${dep.type}'`
        ),
      };
    }
    if (!inRange(dep.fromTaskIndex) || !inRange(dep.toTaskIndex)) {
      return {
        ok: false,
        failure: fail(
          'INVALID_DEPENDENCY',
          `dependency index out of range: from ${dep.fromTaskIndex}, to ${dep.toTaskIndex} (have ${taskCount} tasks)`
        ),
      };
    }
    if (dep.fromTaskIndex === dep.toTaskIndex) {
      return {
        ok: false,
        failure: fail(
          'INVALID_DEPENDENCY',
          `dependency from and to must differ (both ${dep.fromTaskIndex})`
        ),
      };
    }
  }

  return {
    ok: true,
    plan: {
      feature: featurePlanned.plan,
      tasks: taskPlans,
      templateIdsUsed: {
        feature: featurePlanned.plan.templateId,
        task: taskRes.templateId,
      },
    },
  };
}
