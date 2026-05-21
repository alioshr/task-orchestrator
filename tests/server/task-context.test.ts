import { test, expect, beforeAll } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { execute } from '../../src/repos/base';
import { Priority } from '../../src/domain/types';
import { ensureDefaultTemplates } from '../../src/compose/ensure-defaults';
import { composeStory } from '../../src/compose/story';
import { buildFetchHandler } from '../../src/server/http';

const handler = buildFetchHandler();

beforeAll(() => {
  const ensured = ensureDefaultTemplates();
  if (!ensured.success) throw new Error(`arrange ensureDefaultTemplates failed: ${ensured.error}`);
});

let seq = 0;
function uniq(label: string): string {
  seq += 1;
  return `TC-${label}-${seq}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
function mkProject(): string {
  const r = createProject({ name: uniq('proj'), summary: 'ctx fixture' });
  if (!r.success) throw new Error(`fixture: ${r.error}`);
  return r.data.id;
}
function contextReq(id: string): Request {
  return new Request(`http://localhost/agent/tasks/${id}/context`, { method: 'GET' });
}
async function readJson(res: Response): Promise<any> {
  return await res.json();
}

test('rich bundle: task with feature + project + sections, plus identity-only project', async () => {
  // Use composeStory so the task has a real feature with template sections applied.
  const projectId = mkProject();
  const featureName = uniq('feat');
  const taskTitle = uniq('task');
  const result = composeStory({
    projectId,
    story: {
      name: featureName,
      summary: 'feature summary',
      priority: 'HIGH',
      sections: { Problem: 'a problem', 'Implementation Plan': 'a plan' },
    },
    tasks: [
      {
        title: taskTitle,
        summary: 'task summary',
        priority: 'HIGH',
        complexity: 3,
        sections: {
          'Implementation Plan': 'task plan',
          'Context Files': 'task context files',
          Verification: 'task verification',
        },
      },
    ],
  });
  expect(result.success).toBe(true);
  if (!result.success) return;
  const taskId = result.data.tasks[0]!.id;
  const featureId = result.data.feature.id;

  const res = await handler(contextReq(taskId));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(true);

  const bundle = body.data;
  // Task projection — clean shape, with sections present.
  expect(bundle.task.id).toBe(taskId);
  expect(bundle.task.title).toBe(taskTitle);
  expect(bundle.task.priority).toBe('HIGH');
  expect(bundle.task.complexity).toBe(3);
  expect(bundle.task.status).toBe('NEW');
  expect(typeof bundle.task.version).toBe('number');
  expect(bundle.task.blockedReason).toBeNull();
  expect(bundle.task.sections['Implementation Plan']).toBe('task plan');
  expect(bundle.task.sections['Context Files']).toBe('task context files');
  expect(bundle.task.sections.Verification).toBe('task verification');

  // Feature: identity + sections.
  expect(bundle.feature.id).toBe(featureId);
  expect(bundle.feature.name).toBe(featureName);
  expect(bundle.feature.sections.Problem).toBe('a problem');
  expect(bundle.feature.sections['Implementation Plan']).toBe('a plan');

  // Project: identity only.
  expect(bundle.project).toEqual({ id: projectId, name: expect.any(String) });
  expect(Object.keys(bundle.project).sort()).toEqual(['id', 'name']);

  // Dependency state: no blockers / no dependents on a freshly-planned task.
  expect(bundle.blockedBy).toEqual([]);
  expect(bundle.blocks).toEqual([]);

  // Siblings are excluded by default (locked design — YAGNI).
  expect(bundle.siblings).toBeUndefined();
});

test('bare task (no feature/project) -> feature and project are null; sections {}', async () => {
  const bare = createTask({ title: uniq('bare'), summary: 's', priority: Priority.MEDIUM, complexity: 1 });
  if (!bare.success) throw new Error(`fixture: ${bare.error}`);

  const res = await handler(contextReq(bare.data.id));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task.id).toBe(bare.data.id);
  expect(body.data.task.sections).toEqual({});
  expect(body.data.feature).toBeNull();
  expect(body.data.project).toBeNull();
  expect(body.data.blockedBy).toEqual([]);
  expect(body.data.blocks).toEqual([]);
});

test('blockedBy populated: blocker task surfaces as {id, title, status}', async () => {
  const blocker = createTask({ title: uniq('blocker'), summary: 's', priority: Priority.HIGH, complexity: 1 });
  const dependent = createTask({ title: uniq('dependent'), summary: 's', priority: Priority.HIGH, complexity: 1 });
  if (!blocker.success || !dependent.success) throw new Error('fixture');
  execute('UPDATE tasks SET blocked_by = ? WHERE id = ?', [JSON.stringify([blocker.data.id]), dependent.data.id]);

  const res = await handler(contextReq(dependent.data.id));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.blockedBy).toEqual([
    { id: blocker.data.id, title: blocker.data.title, status: 'NEW' },
  ]);

  // From the blocker's side, the dependent should appear in `blocks`.
  const res2 = await handler(contextReq(blocker.data.id));
  const body2 = await readJson(res2);
  expect(body2.success).toBe(true);
  expect(body2.data.blocks).toEqual([
    { id: dependent.data.id, title: dependent.data.title, status: 'NEW' },
  ]);
});

test('NO_OP blocker surfaces as a special marker entry; blockedReason exposed', async () => {
  const t = createTask({ title: uniq('noop'), summary: 's', priority: Priority.HIGH, complexity: 1 });
  if (!t.success) throw new Error('fixture');
  execute(`UPDATE tasks SET blocked_by = ?, blocked_reason = ? WHERE id = ?`, [
    JSON.stringify(['NO_OP']),
    'waiting on external approval',
    t.data.id,
  ]);

  const res = await handler(contextReq(t.data.id));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task.blockedReason).toBe('waiting on external approval');
  expect(body.data.blockedBy).toEqual([{ id: 'NO_OP', title: 'NO_OP', status: 'NO_OP' }]);
});

test('unknown task id (well-formed UUID, not in DB) -> 422 NOT_FOUND', async () => {
  const res = await handler(contextReq('00000000-0000-0000-0000-000000000000'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('NOT_FOUND');
});

test('malformed task id -> 422 MISSING_FIELD (not silently NOT_FOUND)', async () => {
  const res = await handler(contextReq('not-a-uuid'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(body.error).toContain('UUID');
});
