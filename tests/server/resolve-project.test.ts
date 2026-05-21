import { test, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { buildFetchHandler } from '../../src/server/http';

// Contract tests for GET /agent/projects/resolve through the PURE fetch
// handler (no Bun.serve). The temp DB is shared across files, so every test
// uses a uniquely generated project name and scopes its assertions strictly
// to the ids it created.

const handler = buildFetchHandler();

let seq = 0;
function uniqName(label: string): string {
  seq += 1;
  return `RP-${label}-${seq}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function seedProject(name: string): string {
  const r = createProject({ name, summary: 'resolve fixture' });
  if (!r.success) throw new Error(`fixture createProject failed: ${r.error}`);
  return r.data.id;
}

async function readJson(res: Response): Promise<any> {
  return await res.json();
}

function resolveReq(query: string): Request {
  return new Request(`http://localhost/agent/projects/resolve${query}`, { method: 'GET' });
}

test('exact match -> 200 { project: { id, name } }', async () => {
  const name = uniqName('match');
  const id = seedProject(name);
  const res = await handler(resolveReq(`?name=${encodeURIComponent(name)}`));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.project).toEqual({ id, name });
  // identity-only projection: no summary/version/etc leak through.
  expect(Object.keys(body.data.project).sort()).toEqual(['id', 'name']);
});

test('no match -> 200 { project: null, reason: "NOT_FOUND" }', async () => {
  const missing = uniqName('missing');
  const res = await handler(resolveReq(`?name=${encodeURIComponent(missing)}`));
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.success).toBe(true);
  expect(body.data.project).toBeNull();
  expect(body.data.reason).toBe('NOT_FOUND');
});

test('ambiguous (multiple projects share the name) -> 422 AMBIGUOUS_PROJECT with candidates', async () => {
  const name = uniqName('amb');
  const a = seedProject(name);
  const b = seedProject(name);
  const res = await handler(resolveReq(`?name=${encodeURIComponent(name)}`));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('AMBIGUOUS_PROJECT');
  expect(Array.isArray(body.details?.candidates)).toBe(true);
  expect(body.details.candidates).toHaveLength(2);
  // identity-only candidates (no summary leak), and both ids present.
  for (const c of body.details.candidates) {
    expect(Object.keys(c).sort()).toEqual(['id', 'name']);
    expect(c.name).toBe(name);
  }
  const candidateIds = body.details.candidates.map((c: any) => c.id).sort();
  expect(candidateIds).toEqual([a, b].sort());
});

test('missing name query -> 422 MISSING_FIELD', async () => {
  const res = await handler(resolveReq(''));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

test('blank name query -> 422 MISSING_FIELD', async () => {
  const res = await handler(resolveReq('?name=%20%20'));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});
