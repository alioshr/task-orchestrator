import { test, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import {
  createTemplate,
  addTemplateSection,
  disableTemplate,
} from '../../src/repos/templates';
import { getTask, searchTasks } from '../../src/repos/tasks';
import { getSections } from '../../src/repos/sections';
import { searchFeatures } from '../../src/repos/features';
import { EntityType } from '../../src/domain/types';
import { ensureDefaultTemplates } from '../../src/compose/ensure-defaults';
import { composeStory } from '../../src/compose/story';
import type {
  ComposeStoryResult,
  ComposeStoryValidationFailure,
} from '../../src/compose/story';

// Narrow a failed result to a validation failure (the only variant carrying
// `details`); fails the test loudly if it is an unexpected INTERNAL failure.
function asValidationFailure(
  result: ComposeStoryResult
): ComposeStoryValidationFailure {
  if (result.success) {
    throw new Error('expected a failure, got success');
  }
  if (result.code === 'INTERNAL') {
    throw new Error(`expected a validation failure, got INTERNAL: ${result.error}`);
  }
  return result;
}

// Runs against the REAL migrated temp DB (the bun:test preload preload already ran
// runMigrations + initConfig). No mocks. Arrange uses the BE's real
// createProject + the GUI's real ensureDefaultTemplates(); results are
// independently re-read via the BE's real getSections/getTask/searchFeatures so
// the assertions prove what actually persisted (or, for a Phase-A failure, that
// NOTHING was ever written — zero-writes by construction).
//
// The temp DB is SHARED and order-independent across compose test files, so
// every assertion is scoped to the unique names/ids this file creates — NEVER a
// global count.
//
// composeStory does NOT call ensureDefaultTemplates() itself (server startup
// does — Task 1.5); the suite arranges it once.
const ensured = ensureDefaultTemplates();
if (!ensured.success) {
  throw new Error(`arrange ensureDefaultTemplates failed: ${ensured.error}`);
}

let projectSeq = 0;
function makeProject(): string {
  projectSeq += 1;
  const created = createProject({
    name: `story-proj-${projectSeq}-${Date.now()}`,
    summary: 'project for composeStory tests',
  });
  if (!created.success) {
    throw new Error(`fixture createProject failed: ${created.error}`);
  }
  return created.data.id;
}

// Unique, queryable marker so absence ⇒ zero-writes and presence ⇒ persisted.
let nameSeq = 0;
function uniq(label: string): string {
  nameSeq += 1;
  return `CS-${label}-${nameSeq}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function featureExists(name: string): boolean {
  const res = searchFeatures({ query: name });
  if (!res.success) throw new Error(`searchFeatures failed: ${res.error}`);
  return res.data.some((f) => f.name === name);
}

function taskExists(title: string): boolean {
  const res = searchTasks({ query: title });
  if (!res.success) throw new Error(`searchTasks failed: ${res.error}`);
  return res.data.some((t) => t.title === title);
}

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

test('happy path: feature + 3 tasks + filled sections + one BLOCKS dep', () => {
  const projectId = makeProject();
  const featureName = uniq('feat');
  const t0 = uniq('t0');
  const t1 = uniq('t1');
  const t2 = uniq('t2');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 'story summary',
      priority: 'HIGH',
      // GUI Default — Story: Problem(req), Implementation Plan(req),
      // Context Files(opt). Fill both required; leave the optional one empty.
      sections: {
        Problem: 'the user-facing problem',
        'Implementation Plan': 'the story-level plan',
      },
    },
    tasks: [
      {
        title: t0,
        summary: 'task 0 summary',
        priority: 'HIGH',
        complexity: 3,
        // GUI Default — Task required: Implementation Plan, Context Files,
        // Verification. Optional: Dependencies and Constraints, Recommended Agent.
        sections: {
          'Implementation Plan': 't0 plan',
          'Context Files': 't0 files',
          Verification: 't0 verify',
        },
      },
      {
        title: t1,
        summary: 'task 1 summary',
        priority: 'MEDIUM',
        complexity: 5,
        sections: {
          'Implementation Plan': 't1 plan',
          'Context Files': 't1 files',
          Verification: 't1 verify',
          'Recommended Agent': 't1 agent',
        },
      },
      {
        title: t2,
        summary: 'task 2 summary',
        priority: 'LOW',
        complexity: 2,
        sections: {
          'Implementation Plan': 't2 plan',
          'Context Files': 't2 files',
          Verification: 't2 verify',
        },
      },
    ],
    // Task 0 blocks task 1 (A=0 blocks B=1): task0.id appended to task1.blockedBy.
    dependencies: [{ fromTaskIndex: 0, toTaskIndex: 1, type: 'BLOCKS' }],
  });

  expect(result.success).toBe(true);
  if (!result.success) return;

  // Returned shape.
  expect(result.data.feature.name).toBe(featureName);
  expect(result.data.feature.projectId).toBe(projectId);
  expect(result.data.tasks).toHaveLength(3);
  expect(result.data.tasks.map((t) => t.title)).toEqual([t0, t1, t2]);
  expect(
    result.data.tasks.every((t) => t.featureId === result.data.feature.id)
  ).toBe(true);

  expect(result.data.templateIdsUsed.feature).toBeTruthy();
  expect(result.data.templateIdsUsed.task).toBeTruthy();

  // Optional sections not supplied are recorded; required/supplied are not.
  expect(result.data.sectionsLeftEmpty.feature).toEqual(['Context Files']);
  expect(result.data.sectionsLeftEmpty.task['0']).toEqual([
    'Dependencies and Constraints',
    'Recommended Agent',
  ]);
  expect(result.data.sectionsLeftEmpty.task['1']).toEqual([
    'Dependencies and Constraints',
  ]);
  expect(result.data.sectionsLeftEmpty.task['2']).toEqual([
    'Dependencies and Constraints',
    'Recommended Agent',
  ]);

  // Independently re-fetch sections via the BE: content actually written.
  const featSecs = getSections(result.data.feature.id, EntityType.FEATURE);
  expect(featSecs.success).toBe(true);
  if (!featSecs.success) return;
  const featByTitle = new Map(featSecs.data.map((s) => [s.title, s.content]));
  expect(featByTitle.get('Problem')).toBe('the user-facing problem');
  expect(featByTitle.get('Implementation Plan')).toBe('the story-level plan');

  const task1Secs = getSections(result.data.tasks[1]!.id, EntityType.TASK);
  expect(task1Secs.success).toBe(true);
  if (!task1Secs.success) return;
  const t1ByTitle = new Map(task1Secs.data.map((s) => [s.title, s.content]));
  expect(t1ByTitle.get('Implementation Plan')).toBe('t1 plan');
  expect(t1ByTitle.get('Recommended Agent')).toBe('t1 agent');

  // Dependency landed: task0 blocks task1 ⇒ task0.id in task1.blockedBy.
  const reTask1 = getTask(result.data.tasks[1]!.id);
  expect(reTask1.success).toBe(true);
  if (!reTask1.success) return;
  expect(reTask1.data.blockedBy).toContain(result.data.tasks[0]!.id);
  // Not the reverse.
  const reTask0 = getTask(result.data.tasks[0]!.id);
  expect(reTask0.success).toBe(true);
  if (!reTask0.success) return;
  expect(reTask0.data.blockedBy).toEqual([]);
});

// ---------------------------------------------------------------------------
// Phase-A failures — zero writes BY CONSTRUCTION
// ---------------------------------------------------------------------------

test('unknown section in task index 1 -> UNKNOWN_SECTION + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-unknown');
  const t0 = uniq('rb-t0-unknown');
  const t1 = uniq('rb-t1-unknown');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
      {
        title: t1,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
          'Totally Bogus Section': 'nope',
        },
      },
    ],
  });

  const failure = asValidationFailure(result);
  expect(failure.code).toBe('UNKNOWN_SECTION');
  expect(failure.details?.entity).toBe('task');
  expect(failure.details?.taskIndex).toBe(1);
  expect(failure.details?.unknownSectionKeys).toEqual([
    'Totally Bogus Section',
  ]);
  expect(failure.details?.allowedSectionTitles).toEqual([
    'Implementation Plan',
    'Context Files',
    'Verification',
    'Dependencies and Constraints',
    'Recommended Agent',
  ]);

  // Zero writes by construction (Phase A never created anything).
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
  expect(taskExists(t1)).toBe(false);
});

test('whitespace-only required feature section -> MISSING_REQUIRED_SECTION + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-reqblank');
  const t0 = uniq('rb-t0-reqblank');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      // Implementation Plan is required but whitespace-only ⇒ missing.
      sections: { Problem: 'p', 'Implementation Plan': '   \n\t  ' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  const failure = asValidationFailure(result);
  expect(failure.code).toBe('MISSING_REQUIRED_SECTION');
  expect(failure.details?.entity).toBe('feature');
  expect(failure.details?.missingRequiredSections).toEqual([
    'Implementation Plan',
  ]);

  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('absent required task section -> MISSING_REQUIRED_SECTION + taskIndex + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-taskreq');
  const t0 = uniq('rb-t0-taskreq');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        // 'Verification' (required) absent entirely.
        sections: { 'Implementation Plan': 'ip', 'Context Files': 'cf' },
      },
    ],
  });

  const failure = asValidationFailure(result);
  expect(failure.code).toBe('MISSING_REQUIRED_SECTION');
  expect(failure.details?.entity).toBe('task');
  expect(failure.details?.taskIndex).toBe(0);
  expect(failure.details?.missingRequiredSections).toEqual(['Verification']);

  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('disabled explicit templateIds.feature -> BAD_TEMPLATE + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-disabled');
  const t0 = uniq('rb-t0-disabled');

  const tpl = createTemplate({
    name: uniq('disabled-feature-tpl'),
    description: 'a disabled feature template',
    targetEntityType: EntityType.FEATURE,
  });
  if (!tpl.success) throw new Error(`arrange createTemplate failed: ${tpl.error}`);
  const addSec = addTemplateSection({
    templateId: tpl.data.id,
    title: 'Problem',
    usageDescription: 'd',
    contentSample: 'Problem',
    isRequired: true,
    ordinal: 0,
  });
  if (!addSec.success)
    throw new Error(`arrange addTemplateSection failed: ${addSec.error}`);
  const disabled = disableTemplate(tpl.data.id);
  if (!disabled.success)
    throw new Error(`arrange disable failed: ${disabled.error}`);

  const result = composeStory({
    projectId,
    templateIds: { feature: tpl.data.id },
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  const failure = asValidationFailure(result);
  expect(failure.code).toBe('BAD_TEMPLATE');
  expect(failure.details?.entity).toBe('feature');

  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('wrong-target explicit templateIds.feature (a TASK template) -> BAD_TEMPLATE + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-wrongtarget');
  const t0 = uniq('rb-t0-wrongtarget');

  const taskTpl = createTemplate({
    name: uniq('wrongtarget-task-tpl'),
    description: 'enabled task template misused as feature id',
    targetEntityType: EntityType.TASK,
  });
  if (!taskTpl.success)
    throw new Error(`arrange createTemplate failed: ${taskTpl.error}`);

  const result = composeStory({
    projectId,
    templateIds: { feature: taskTpl.data.id },
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: {},
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  const failure = asValidationFailure(result);
  expect(failure.code).toBe('BAD_TEMPLATE');
  expect(failure.details?.entity).toBe('feature');

  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

// ---------------------------------------------------------------------------
// MISSING_FIELD (input + dependency structural validation)
// ---------------------------------------------------------------------------

test('missing projectId -> MISSING_FIELD', () => {
  const result = composeStory({
    projectId: '',
    story: {
      name: uniq('mf-feat'),
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: uniq('mf-t0'),
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('MISSING_FIELD');
});

test('missing story.summary -> MISSING_FIELD + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('mf-summary-feat');
  const t0 = uniq('mf-summary-t0');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: '',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('non-string story.name -> MISSING_FIELD + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('mf-name-feat');
  const t0 = uniq('mf-name-t0');

  const result = composeStory({
    projectId,
    story: {
      name: 123 as unknown as string,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('invalid task priority enum -> MISSING_FIELD + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('mf-priority-feat');
  const t0 = uniq('mf-priority-t0');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'URGENT',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('task with out-of-range complexity -> MISSING_FIELD + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('mf-cx-feat');
  const t0 = uniq('mf-cx-t0');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 0, // invalid: must be integer 1..10
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('dependency index out of range -> INVALID_DEPENDENCY + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-depidx');
  const t0 = uniq('rb-t0-depidx');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
    // toTaskIndex 5 does not exist (only index 0).
    dependencies: [{ fromTaskIndex: 0, toTaskIndex: 5, type: 'BLOCKS' }],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('INVALID_DEPENDENCY');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('self-dependency (from === to) -> INVALID_DEPENDENCY + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-selfdep');
  const t0 = uniq('rb-t0-selfdep');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
    dependencies: [{ fromTaskIndex: 0, toTaskIndex: 0, type: 'BLOCKS' }],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('INVALID_DEPENDENCY');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('dependencies:[null] -> INVALID_DEPENDENCY + zero writes', () => {
  const projectId = makeProject();
  const featureName = uniq('rb-feat-null-dep');
  const t0 = uniq('rb-t0-null-dep');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
    dependencies: [
      null as unknown as { fromTaskIndex: number; toTaskIndex: number; type: 'BLOCKS' },
    ],
  });

  expect(result.success).toBe(false);
  if (result.success) return;
  expect(result.code).toBe('INVALID_DEPENDENCY');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

// ---------------------------------------------------------------------------
// Coverage minors
// ---------------------------------------------------------------------------

test('whitespace-only OPTIONAL section -> left empty, not written (template default preserved)', () => {
  const projectId = makeProject();
  const featureName = uniq('ws-opt-feat');
  const t0 = uniq('ws-opt-t0');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      // 'Context Files' is OPTIONAL; whitespace-only ⇒ treated as left empty.
      sections: {
        Problem: 'p',
        'Implementation Plan': 'ip',
        'Context Files': '  \n\t ',
      },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
  });

  expect(result.success).toBe(true);
  if (!result.success) return;

  // Recorded as left empty (the whitespace value did not count as supplied).
  expect(result.data.sectionsLeftEmpty.feature).toEqual(['Context Files']);

  // Re-fetch via the BE, scoped to the created feature id: the optional
  // section keeps its template default content (contentSample === title),
  // never the whitespace input.
  const featSecs = getSections(result.data.feature.id, EntityType.FEATURE);
  expect(featSecs.success).toBe(true);
  if (!featSecs.success) return;
  const byTitle = new Map(featSecs.data.map((s) => [s.title, s.content]));
  expect(byTitle.get('Context Files')).toBe('Context Files');
  // The required filled sections were still written.
  expect(byTitle.get('Problem')).toBe('p');
  expect(byTitle.get('Implementation Plan')).toBe('ip');
});

test('happy path with TWO dependencies (0->1 and 0->2) -> both blockers land', () => {
  const projectId = makeProject();
  const featureName = uniq('twodep-feat');
  const t0 = uniq('twodep-t0');
  const t1 = uniq('twodep-t1');
  const t2 = uniq('twodep-t2');

  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 's',
      priority: 'HIGH',
      sections: { Problem: 'p', 'Implementation Plan': 'ip' },
    },
    tasks: [
      {
        title: t0,
        summary: 's',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
      {
        title: t1,
        summary: 's',
        priority: 'MEDIUM',
        complexity: 4,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
      {
        title: t2,
        summary: 's',
        priority: 'LOW',
        complexity: 2,
        sections: {
          'Implementation Plan': 'ip',
          'Context Files': 'cf',
          Verification: 'v',
        },
      },
    ],
    // task0 blocks task1 AND task0 blocks task2.
    dependencies: [
      { fromTaskIndex: 0, toTaskIndex: 1, type: 'BLOCKS' },
      { fromTaskIndex: 0, toTaskIndex: 2, type: 'BLOCKS' },
    ],
  });

  expect(result.success).toBe(true);
  if (!result.success) return;

  const blockerId = result.data.tasks[0]!.id;

  const reTask1 = getTask(result.data.tasks[1]!.id);
  expect(reTask1.success).toBe(true);
  if (!reTask1.success) return;
  expect(reTask1.data.blockedBy).toContain(blockerId);

  const reTask2 = getTask(result.data.tasks[2]!.id);
  expect(reTask2.success).toBe(true);
  if (!reTask2.success) return;
  expect(reTask2.data.blockedBy).toContain(blockerId);

  // The blocker itself is blocked by nothing.
  const reTask0 = getTask(blockerId);
  expect(reTask0.success).toBe(true);
  if (!reTask0.success) return;
  expect(reTask0.data.blockedBy).toEqual([]);
});
