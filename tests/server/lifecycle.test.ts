import { test, expect, beforeAll, beforeEach } from 'bun:test';
import { useTestPipelines } from '../../src/test-setup';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask, getTask } from '../../src/repos/tasks';
import { execute } from '../../src/repos/base';
import { Priority } from '../../src/domain/types';
import { ensureDefaultTemplates } from '../../src/compose/ensure-defaults';
import { buildFetchHandler } from '../../src/server/http';

const handler = buildFetchHandler();

beforeAll(() => {
  const ensured = ensureDefaultTemplates();
  if (!ensured.success) throw new Error(`arrange: ${ensured.error}`);
});

beforeEach(() => {
  useTestPipelines();
});

let seq = 0;
function uniq(label: string): string {
  seq += 1;
  return `LC-${label}-${seq}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
function mkProjectFeatureTask(): { projectId: string; featureId: string; taskId: string } {
  const p = createProject({ name: uniq('proj'), summary: 's' });
  if (!p.success) throw new Error(`fixture: ${p.error}`);
  const f = createFeature({ projectId: p.data.id, name: uniq('feat'), summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error(`fixture: ${f.error}`);
  const t = createTask({ featureId: f.data.id, title: uniq('task'), summary: 's', priority: Priority.HIGH, complexity: 3 });
  if (!t.success) throw new Error(`fixture: ${t.error}`);
  return { projectId: p.data.id, featureId: f.data.id, taskId: t.data.id };
}

function lifecycleReq(id: string, action: 'start' | 'complete' | 'block', body?: unknown): Request {
  return new Request(`http://localhost/agent/tasks/${id}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
  });
}
async function readJson(res: Response): Promise<any> { return await res.json(); }

// ---------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------

test('POST /start on NEW task -> 200 task.status=ACTIVE, version bumped (no version required from agent)', async () => {
  const { taskId } = mkProjectFeatureTask();
  const res = await handler(lifecycleReq(taskId, 'start'));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task.id).toBe(taskId);
  expect(body.data.task.status).toBe('ACTIVE');
  expect(body.data.task.version).toBe(2);
  expect(body.data.transition).toEqual({ from: 'NEW', to: 'ACTIVE' });
});

test('POST /start accepts a dashed task id by normalizing it to the dashless DB id', async () => {
  const { taskId } = mkProjectFeatureTask();
  const dashed = `${taskId.slice(0, 8)}-${taskId.slice(8, 12)}-${taskId.slice(12, 16)}-${taskId.slice(16, 20)}-${taskId.slice(20, 32)}`;
  const res = await handler(lifecycleReq(dashed, 'start'));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task.id).toBe(taskId);
  expect(body.data.task.status).toBe('ACTIVE');
});

test('POST /complete on ACTIVE task -> 200 task.status=CLOSED', async () => {
  const { taskId } = mkProjectFeatureTask();
  await handler(lifecycleReq(taskId, 'start'));
  const res = await handler(lifecycleReq(taskId, 'complete'));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task.status).toBe('CLOSED');
  expect(body.data.transition).toEqual({ from: 'ACTIVE', to: 'CLOSED' });
});

test('POST /start on terminal task -> 422 TASK_TERMINAL', async () => {
  const { taskId } = mkProjectFeatureTask();
  await handler(lifecycleReq(taskId, 'start'));
  await handler(lifecycleReq(taskId, 'complete'));
  const res = await handler(lifecycleReq(taskId, 'start'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('TASK_TERMINAL');
});

test('POST /start on blocked task -> 422 TASK_BLOCKED', async () => {
  const { taskId } = mkProjectFeatureTask();
  execute('UPDATE tasks SET blocked_by = \'["x"]\' WHERE id = ?', [taskId]);
  const res = await handler(lifecycleReq(taskId, 'start'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('TASK_BLOCKED');
});

test('POST /start on unknown id -> 422 NOT_FOUND', async () => {
  const res = await handler(lifecycleReq('00000000-0000-0000-0000-000000000000', 'start'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('NOT_FOUND');
});

test('POST /start on malformed id -> 422 MISSING_FIELD', async () => {
  const res = await handler(lifecycleReq('not-a-uuid', 'start'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

// ---------------------------------------------------------------------------
// block
// ---------------------------------------------------------------------------

test('POST /block with reason (no blockedBy) -> 200, task NO_OP-blocked with reason', async () => {
  const { taskId } = mkProjectFeatureTask();
  const res = await handler(lifecycleReq(taskId, 'block', { reason: 'awaiting approval' }));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task.id).toBe(taskId);
  expect(body.data.addedBlockers).toEqual(['NO_OP']);

  const reloaded = getTask(taskId);
  if (!reloaded.success) throw new Error('reload failed');
  expect(reloaded.data.blockedBy).toContain('NO_OP');
  expect(reloaded.data.blockedReason).toBe('awaiting approval');
});

test('POST /block with blockedBy UUIDs -> 200, blockers merged', async () => {
  const { taskId: a } = mkProjectFeatureTask();
  const { taskId: b } = mkProjectFeatureTask();
  const res = await handler(lifecycleReq(a, 'block', { reason: 'depends on b', blockedBy: [b] }));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  // BE normalizes to dashless lowercase; assert membership rather than equality.
  const dashlessB = b.replace(/-/g, '').toLowerCase();
  expect(body.data.totalBlockers).toContain(dashlessB);
});

test('POST /block without reason -> 422 MISSING_FIELD (structural)', async () => {
  const { taskId } = mkProjectFeatureTask();
  const res = await handler(lifecycleReq(taskId, 'block', { blockedBy: [] }));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

test('POST /block with unknown blocker id -> 422 VALIDATION_ERROR', async () => {
  const { taskId } = mkProjectFeatureTask();
  const res = await handler(lifecycleReq(taskId, 'block', {
    reason: 'r',
    blockedBy: ['ffffffffffffffffffffffffffffffff'],
  }));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('VALIDATION_ERROR');
});

test('POST /block on malformed id -> 422 MISSING_FIELD', async () => {
  const res = await handler(lifecycleReq('not-a-uuid', 'block', { reason: 'r' }));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});
