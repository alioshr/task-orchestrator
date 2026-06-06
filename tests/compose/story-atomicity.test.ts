import { test, expect, mock } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { ensureDefaultTemplates } from '../../src/compose/ensure-defaults';
import { searchFeatures } from '../../src/repos/features';
import * as tasksRepo from '../../src/repos/tasks';
import * as featuresRepo from '../../src/repos/features';

// True-ACID proof for composeStory: a write fault PART-WAY through Phase B must
// leave ZERO rows — the whole story rolls back atomically. This is RED against
// the old "best-effort compensation" design (a swallowed deleteFeature failure
// left the feature + already-created tasks orphaned) and GREEN once Phase B
// runs inside a single transaction().
//
// We inject the only failure mode that matters: a mid-Phase-B BE write fault
// (Phase A validates everything else, so no natural input reaches Phase B
// broken). We also disable the legacy compensation (deleteFeature) so that a
// NON-atomic implementation is forced to leave orphans — exposing the hole.

const realCreateTask = tasksRepo.createTask;
let createTaskCalls = 0;
let injectFaultOnSecondTask = false;

mock.module('../../src/repos/tasks', () => ({
  ...tasksRepo,
  createTask: (params: Parameters<typeof realCreateTask>[0]) => {
    createTaskCalls += 1;
    if (injectFaultOnSecondTask && createTaskCalls === 2) {
      return {
        success: false as const,
        error: 'simulated mid-Phase-B write fault',
        code: 'INTERNAL_ERROR',
      };
    }
    return realCreateTask(params);
  },
}));

mock.module('../../src/repos/features', () => ({
  ...featuresRepo,
  // A non-atomic composeStory relies on this to clean up. Make it fail like a
  // real compensation can — an atomic implementation must not need it at all.
  deleteFeature: () => {
    throw new Error('compensation disabled — atomicity must not depend on it');
  },
}));

ensureDefaultTemplates();

function makeStoryInput(featureName: string, t0: string, t1: string) {
  return {
    projectId: createProject({
      name: `acid-proj-${featureName}`,
      summary: 'atomicity test project',
    }),
    input: {
      story: {
        name: featureName,
        summary: 'story summary',
        priority: 'HIGH' as const,
        sections: {
          Problem: 'p',
          'Implementation Plan': 'plan',
        },
      },
      tasks: [
        {
          title: t0,
          summary: 't0 summary',
          priority: 'HIGH' as const,
          complexity: 3,
          sections: {
            'Implementation Plan': 'a',
            'Context Files': 'b',
            Verification: 'c',
          },
        },
        {
          title: t1,
          summary: 't1 summary',
          priority: 'LOW' as const,
          complexity: 2,
          sections: {
            'Implementation Plan': 'a',
            'Context Files': 'b',
            Verification: 'c',
          },
        },
      ],
    },
  };
}

test('composeStory rolls back the whole story atomically on a mid-Phase-B write fault', async () => {
  const { composeStory } = await import('../../src/compose/story');

  const featureName = `ACID-feat-${Date.now()}`;
  const t0 = `ACID-t0-${Date.now()}`;
  const t1 = `ACID-t1-${Date.now()}`;

  const proj = makeStoryInput(featureName, t0, t1);
  if (!proj.projectId.success) throw new Error('fixture project failed');
  const projectId = proj.projectId.data.id;

  injectFaultOnSecondTask = true;
  createTaskCalls = 0;
  const result = composeStory({ projectId, ...proj.input });
  injectFaultOnSecondTask = false;

  // The fault surfaces as INTERNAL.
  expect(result.success).toBe(false);

  // ATOMICITY: the feature created first must be gone, and so must task 0
  // (which was successfully created before the fault). Nothing persisted.
  const features = searchFeatures({ query: featureName });
  if (!features.success) throw new Error('searchFeatures failed');
  expect(features.data.some((f) => f.name === featureName)).toBe(false);

  const tasks = tasksRepo.searchTasks({ query: t0 });
  if (!tasks.success) throw new Error('searchTasks failed');
  expect(tasks.data.some((t) => t.title === t0)).toBe(false);
});
