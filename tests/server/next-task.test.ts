import { test, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { Priority } from '../../src/domain/types';
import { buildFetchHandler } from '../../src/server/http';

const handler = buildFetchHandler();

let seq = 0;
function uniq(label: string): string {
  seq += 1;
  return `NT-${label}-${seq}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function mkProject(): string {
  const r = createProject({ name: uniq('proj'), summary: 'next-task fixture' });
  if (!r.success) throw new Error(`fixture: ${r.error}`);
  return r.data.id;
}
function mkFeature(projectId: string): string {
  const r = createFeature({ projectId, name: uniq('feat'), summary: 's', priority: Priority.HIGH });
  if (!r.success) throw new Error(`fixture: ${r.error}`);
  return r.data.id;
}
function mkTask(featureId: string, opts: { priority?: Priority; complexity?: number; title?: string } = {}): string {
  const r = createTask({
    featureId,
    title: opts.title ?? uniq('task'),
    summary: 's',
    priority: opts.priority ?? Priority.HIGH,
    complexity: opts.complexity ?? 3,
  });
  if (!r.success) throw new Error(`fixture: ${r.error}`);
  return r.data.id;
}

function nextReq(query: string): Request {
  return new Request(`http://localhost/agent/tasks/next${query}`, { method: 'GET' });
}
async function readJson(res: Response): Promise<any> {
  return await res.json();
}

test('ready task -> 200 { task: { id, title, status, priority, ... } } in clean (non-raw) shape', async () => {
  const projectId = mkProject();
  const featureId = mkFeature(projectId);
  const taskId = mkTask(featureId, { title: uniq('want'), priority: Priority.HIGH, complexity: 2 });

  const res = await handler(nextReq(`?projectId=${encodeURIComponent(projectId)}`));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task).not.toBeNull();
  expect(body.data.task.id).toBe(taskId);
  expect(body.data.task.status).toBe('NEW');
  expect(body.data.task.priority).toBe('HIGH');
  expect(body.data.task.complexity).toBe(2);
  expect(body.data.task.featureId).toBe(featureId);
  expect(body.data.task.projectId).toBe(projectId);
  expect(typeof body.data.task.version).toBe('number');
  // Adapter MUST present a clean (camelCase) shape — never the raw snake_case
  // row that the BE selection service returns.
  expect(body.data.task.feature_id).toBeUndefined();
  expect(body.data.task.project_id).toBeUndefined();
});

test('accepts a dashed UUID projectId by normalizing it to the dashless DB id', async () => {
  const projectId = mkProject(); // dashless 32-hex
  const featureId = mkFeature(projectId);
  const taskId = mkTask(featureId, { title: uniq('dash'), priority: Priority.HIGH });

  // Re-dash the stored id into RFC-4122 8-4-4-4-12 form, as a client might paste it.
  const dashed = `${projectId.slice(0, 8)}-${projectId.slice(8, 12)}-${projectId.slice(12, 16)}-${projectId.slice(16, 20)}-${projectId.slice(20, 32)}`;
  expect(dashed).toContain('-');

  const res = await handler(nextReq(`?projectId=${encodeURIComponent(dashed)}`));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task?.id).toBe(taskId);
});

test('no ready task -> 200 { task: null, reason: "NO_READY_TASK" }', async () => {
  const projectId = mkProject();
  const res = await handler(nextReq(`?projectId=${encodeURIComponent(projectId)}`));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task).toBeNull();
  expect(body.data.reason).toBe('NO_READY_TASK');
});

test('missing projectId -> 422 MISSING_FIELD', async () => {
  const res = await handler(nextReq(''));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

test('blank projectId -> 422 MISSING_FIELD', async () => {
  const res = await handler(nextReq('?projectId=%20%20'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

test('malformed projectId -> 422 MISSING_FIELD (not silently NO_READY_TASK)', async () => {
  // A non-UUID input must be rejected up-front; if it slipped through to
  // getNextTask the SQL would simply find no rows and return the branchable
  // "nothing to do" shape, conflating bad input with "no work available."
  const res = await handler(nextReq('?projectId=not-a-uuid'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(body.error).toContain('UUID');
});

test('dashless 32-hex projectId is accepted as a valid UUID shape', async () => {
  // The BE block/unblock normalizers accept this form, so the resolver must
  // too — rejecting a dashless id would create an arbitrary GUI-side rule.
  const res = await handler(nextReq('?projectId=' + 'a'.repeat(32)));
  // No project with this id exists; the contract says branchable success.
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.task).toBeNull();
  expect(body.data.reason).toBe('NO_READY_TASK');
});
