import { test, expect, beforeAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createProject } from '../../src/repos/projects';
import { getTask, searchTasks } from '../../src/repos/tasks';
import { getSections } from '../../src/repos/sections';
import { searchFeatures } from '../../src/repos/features';
import { EntityType } from '../../src/domain/types';
import { ensureDefaultTemplates } from '../../src/compose/ensure-defaults';
import { buildFetchHandler } from '../../src/server/http';

// Exercises the REAL server handler against the REAL migrated temp DB
// (the bun:test preload preload already ran runMigrations + initConfig). No mocks.
//
// http.ts is a PURE handler factory: buildFetchHandler() returns a
// (req: Request) => Response|Promise<Response>. It does NO boot side-effects
// and does NOT call ensureDefaultTemplates on import — so the test arranges
// domain data itself (ensureDefaultTemplates + a real createProject) since it
// does NOT run main.ts startup.
//
// We exercise it two equivalent ways: directly via handler(new Request(...))
// AND via a live Bun.serve({port:0}) ephemeral server + fetch, proving both
// the contract and that the factory composes with Bun.serve unchanged.
//
// The temp DB is SHARED and order-independent across test files, so every
// assertion is scoped to unique names/ids this file creates — NEVER a global
// count.

const handler = buildFetchHandler();

beforeAll(() => {
  const ensured = ensureDefaultTemplates();
  if (!ensured.success) {
    throw new Error(`arrange ensureDefaultTemplates failed: ${ensured.error}`);
  }
});

let projectSeq = 0;
function makeProject(): string {
  projectSeq += 1;
  const created = createProject({
    name: `http-proj-${projectSeq}-${Date.now()}`,
    summary: 'project for http tests',
  });
  if (!created.success) {
    throw new Error(`fixture createProject failed: ${created.error}`);
  }
  return created.data.id;
}

let nameSeq = 0;
function uniq(label: string): string {
  nameSeq += 1;
  return `HT-${label}-${nameSeq}-${Date.now()}-${Math.random()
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

// Response.json() is typed `Promise<unknown>` under our strict config. The
// HTTP wire body is dynamic JSON; narrow it once, here, to the discriminated
// shape the contract guarantees (no `any`, no ts-ignore). Tests only ever read
// these fields; deeper data is asserted via independent BE re-fetch.
interface WireBody {
  success?: boolean;
  ok?: boolean;
  code?: string;
  error?: string;
  details?: {
    entity?: string;
    taskIndex?: number;
    unknownSectionKeys?: string[];
    allowedSectionTitles?: string[];
    missingRequiredSections?: string[];
  };
  data?: {
    feature: { id: string; name: string };
    tasks: Array<{ id: string; title: string }>;
    templateIdsUsed: { feature: string; task: string };
    sectionsLeftEmpty: { feature: string[]; task: Record<string, string[]> };
  };
}
async function readJson(res: Response): Promise<WireBody> {
  return (await res.json()) as WireBody;
}

function planRequest(body: unknown, raw?: string): Request {
  return new Request('http://localhost/agent/stories:plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// GET /healthz
// ---------------------------------------------------------------------------

test('GET /healthz -> 200 {ok:true} with JSON content-type', async () => {
  const res = await handler(new Request('http://localhost/healthz'));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/json');
  expect(await res.json()).toEqual({ ok: true });
});

// ---------------------------------------------------------------------------
// POST /agent/projects
// ---------------------------------------------------------------------------

test('POST /agent/projects -> 201, project persisted', async () => {
  const name = uniq('create-proj');
  const res = await handler(
    new Request('http://localhost/agent/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, summary: 'created via route' }),
    })
  );
  expect(res.status).toBe(201);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(true);

  // Independently confirm persistence by resolving the created project.
  const resolved = await handler(
    new Request(`http://localhost/agent/projects/resolve?name=${encodeURIComponent(name)}`)
  );
  expect(resolved.status).toBe(200);
  const rbody = await resolved.json() as { data?: { project?: { name?: string } } };
  expect(rbody.data?.project?.name).toBe(name);
});

test('POST /agent/projects invalid JSON -> 422 MISSING_FIELD', async () => {
  const res = await handler(
    new Request('http://localhost/agent/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    })
  );
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

// ---------------------------------------------------------------------------
// POST /ui/projects/:id/features  and  POST /ui/features/:id/tasks
// ---------------------------------------------------------------------------

test('POST /ui/projects/:id/features -> 201, feature persisted', async () => {
  const projectId = makeProject();
  const name = uniq('ui-feat');
  const res = await handler(
    new Request(`http://localhost/ui/projects/${projectId}/features`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, summary: 'made via /ui', priority: 'HIGH' }),
    })
  );
  expect(res.status).toBe(201);
  expect(res.headers.get('content-type')).toContain('application/json');
  expect((await readJson(res)).success).toBe(true);
  expect(featureExists(name)).toBe(true);
});

test('POST /ui/features/:id/tasks -> 201, task persisted under the feature', async () => {
  const projectId = makeProject();
  const featRes = await handler(
    new Request(`http://localhost/ui/projects/${projectId}/features`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: uniq('ui-parent'), summary: 'parent', priority: 'MEDIUM' }),
    })
  );
  const featBody = (await featRes.json()) as { data?: { id?: string } };
  const featureId = featBody.data!.id!;

  const title = uniq('ui-task');
  const res = await handler(
    new Request(`http://localhost/ui/features/${featureId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, summary: 'made via /ui', priority: 'LOW', complexity: 3 }),
    })
  );
  expect(res.status).toBe(201);
  expect((await readJson(res)).success).toBe(true);
  expect(taskExists(title)).toBe(true);
});

test('POST /ui/features/:id/tasks invalid JSON -> 422 MISSING_FIELD', async () => {
  const res = await handler(
    new Request('http://localhost/ui/features/whatever/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    })
  );
  expect(res.status).toBe(422);
  expect((await readJson(res)).code).toBe('MISSING_FIELD');
});

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

test('POST /agent/stories:plan happy path -> 200, composed for real', async () => {
  const projectId = makeProject();
  const featureName = uniq('feat');
  const t0 = uniq('t0');
  const t1 = uniq('t1');
  const t2 = uniq('t2');

  const res = await handler(
    planRequest({
      projectId,
      story: {
        name: featureName,
        summary: 'story summary',
        priority: 'HIGH',
        sections: {
          Problem: 'the problem',
          'Implementation Plan': 'the plan',
        },
      },
      tasks: [
        {
          title: t0,
          summary: 's',
          priority: 'HIGH',
          complexity: 3,
          sections: {
            'Implementation Plan': 't0 plan',
            'Context Files': 't0 files',
            Verification: 't0 verify',
          },
        },
        {
          title: t1,
          summary: 's',
          priority: 'MEDIUM',
          complexity: 4,
          sections: {
            'Implementation Plan': 't1 plan',
            'Context Files': 't1 files',
            Verification: 't1 verify',
          },
        },
        {
          title: t2,
          summary: 's',
          priority: 'LOW',
          complexity: 2,
          sections: {
            'Implementation Plan': 't2 plan',
            'Context Files': 't2 files',
            Verification: 't2 verify',
          },
        },
      ],
      dependencies: [{ fromTaskIndex: 0, toTaskIndex: 1, type: 'BLOCKS' }],
    })
  );

  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(true);
  const data = body.data;
  if (data === undefined) throw new Error('expected data on 200');
  expect(data.feature.name).toBe(featureName);
  expect(data.tasks).toHaveLength(3);
  expect(data.templateIdsUsed.feature).toBeTruthy();
  expect(data.templateIdsUsed.task).toBeTruthy();
  expect(data.sectionsLeftEmpty.feature).toEqual(['Context Files']);

  // Independently re-fetch via the BE: sections actually written.
  const featSecs = getSections(data.feature.id, EntityType.FEATURE);
  expect(featSecs.success).toBe(true);
  if (!featSecs.success) return;
  const byTitle = new Map(featSecs.data.map((s) => [s.title, s.content]));
  expect(byTitle.get('Problem')).toBe('the problem');
  expect(byTitle.get('Implementation Plan')).toBe('the plan');

  // Blocker landed: task0 blocks task1.
  const reTask1 = getTask(data.tasks[1]!.id);
  expect(reTask1.success).toBe(true);
  if (!reTask1.success) return;
  expect(reTask1.data.blockedBy).toContain(data.tasks[0]!.id);
});

// ---------------------------------------------------------------------------
// Domain validation failure -> 422 (composeStory reached, Phase A)
// ---------------------------------------------------------------------------

test('unknown section title -> 422 UNKNOWN_SECTION + details, zero residue', async () => {
  const projectId = makeProject();
  const featureName = uniq('unk-feat');
  const t0 = uniq('unk-t0');

  const res = await handler(
    planRequest({
      projectId,
      story: {
        name: featureName,
        summary: 's',
        priority: 'HIGH',
        sections: {
          Problem: 'p',
          'Implementation Plan': 'ip',
          'Totally Bogus Section': 'nope',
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
    })
  );

  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('UNKNOWN_SECTION');
  expect(body.details?.entity).toBe('feature');
  expect(body.details?.unknownSectionKeys).toEqual(['Totally Bogus Section']);

  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('INVALID_DEPENDENCY -> 422', async () => {
  const projectId = makeProject();
  const featureName = uniq('dep-feat');
  const t0 = uniq('dep-t0');

  const res = await handler(
    planRequest({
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
      dependencies: [{ fromTaskIndex: 0, toTaskIndex: 9, type: 'BLOCKS' }],
    })
  );

  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('INVALID_DEPENDENCY');
  expect(featureExists(featureName)).toBe(false);
});

// ---------------------------------------------------------------------------
// Malformed / structurally-wrong body -> 422 MISSING_FIELD,
// composeStory NOT reached (no partial writes)
// ---------------------------------------------------------------------------

test('invalid JSON body -> 422 MISSING_FIELD (composeStory not reached)', async () => {
  const res = await handler(
    planRequest(undefined, '{ this is not json')
  );
  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

test('tasks not an array -> 422 MISSING_FIELD, zero writes', async () => {
  const featureName = uniq('struct-feat');
  const res = await handler(
    planRequest({
      projectId: makeProject(),
      story: {
        name: featureName,
        summary: 's',
        priority: 'HIGH',
        sections: { Problem: 'p', 'Implementation Plan': 'ip' },
      },
      tasks: 'not-an-array',
    })
  );
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
});

test('non-object JSON body (array) -> 422 MISSING_FIELD', async () => {
  const res = await handler(planRequest([1, 2, 3]));
  expect(res.status).toBe(422);
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

// C2: structural shapes that used to throw as bare/INTERNAL 500s are rejected
// as 422s. Top-level unusable shapes are stopped by the HTTP guard before
// composeStory; deeper runtime field/dependency shapes are rejected by Phase A.

test('tasks:[null] -> 422 MISSING_FIELD, composeStory not reached', async () => {
  const featureName = uniq('null-task-feat');
  const res = await handler(
    planRequest({
      projectId: makeProject(),
      story: {
        name: featureName,
        summary: 's',
        priority: 'HIGH',
        sections: { Problem: 'p', 'Implementation Plan': 'ip' },
      },
      tasks: [null],
    })
  );
  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
});

test('dependencies:42 -> 422 MISSING_FIELD, composeStory not reached', async () => {
  const featureName = uniq('dep-num-feat');
  const res = await handler(
    planRequest({
      projectId: makeProject(),
      story: {
        name: featureName,
        summary: 's',
        priority: 'HIGH',
        sections: { Problem: 'p', 'Implementation Plan': 'ip' },
      },
      tasks: [
        {
          title: uniq('dep-num-t0'),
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
      dependencies: 42,
    })
  );
  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
});

test('story:42 -> 422 MISSING_FIELD, composeStory not reached', async () => {
  const res = await handler(
    planRequest({
      projectId: makeProject(),
      story: 42,
      tasks: [
        {
          title: uniq('story-num-t0'),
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
    })
  );
  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
});

test('story.name:number -> 422 MISSING_FIELD, zero writes', async () => {
  const t0 = uniq('story-name-number-t0');
  const res = await handler(
    planRequest({
      projectId: makeProject(),
      story: {
        name: 123,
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
    })
  );
  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(taskExists(t0)).toBe(false);
});

test('dependencies:[null] -> 422 INVALID_DEPENDENCY, zero writes', async () => {
  const projectId = makeProject();
  const featureName = uniq('dep-null-feat');
  const t0 = uniq('dep-null-t0');

  const res = await handler(
    planRequest({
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
      dependencies: [null],
    })
  );

  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('INVALID_DEPENDENCY');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

test('invalid task priority enum -> 422 MISSING_FIELD, zero writes', async () => {
  const projectId = makeProject();
  const featureName = uniq('bad-priority-feat');
  const t0 = uniq('bad-priority-t0');

  const res = await handler(
    planRequest({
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
    })
  );

  expect(res.status).toBe(422);
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = await readJson(res);
  expect(body.success).toBe(false);
  expect(body.code).toBe('MISSING_FIELD');
  expect(featureExists(featureName)).toBe(false);
  expect(taskExists(t0)).toBe(false);
});

// ---------------------------------------------------------------------------
// Unknown route / method -> 404
// ---------------------------------------------------------------------------

test('unknown path -> 404 JSON not found', async () => {
  const res = await handler(new Request('http://localhost/nope'));
  expect(res.status).toBe(404);
  expect(res.headers.get('content-type')).toContain('application/json');
  expect(await res.json()).toEqual({ success: false, error: 'not found' });
});

test('wrong method on a known path -> 404', async () => {
  const res = await handler(
    new Request('http://localhost/agent/stories:plan', { method: 'GET' })
  );
  expect(res.status).toBe(404);
  const body = await readJson(res);
  expect(body.success).toBe(false);
});

// ---------------------------------------------------------------------------
// Same factory under a live Bun.serve ephemeral port + fetch
// ---------------------------------------------------------------------------

test('buildFetchHandler composes with Bun.serve({port:0}); fetch /healthz', async () => {
  const server = Bun.serve({ port: 0, fetch: buildFetchHandler() });
  try {
    const res = await fetch(new URL('/healthz', server.url));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  } finally {
    server.stop(true);
  }
});

// ---------------------------------------------------------------------------
// C1 regression lock: spawn the REAL entrypoint OUT OF PROCESS (own boot →
// migrate → initConfig → ensure → serve), in a FRESH temp HOME (not real
// Application Support, not the in-process shared temp DB), on a free port.
// This is exactly the gap that hid the broken `import './boot/home'` path: an
// in-process test never executes main.ts. Read stderr until the
// `listening on` line, fetch GET /healthz, then kill.
// ---------------------------------------------------------------------------

test('src/server/main.ts boots end-to-end out-of-process; GET /healthz -> 200 {ok:true}', async () => {
  const home = mkdtempSync(join(tmpdir(), 'tasks-gui-smoke-'));
  // Free port: bind ephemeral via Bun.serve, read it, release it, reuse it.
  const probe = Bun.serve({ port: 0, fetch: () => new Response('x') });
  const port = probe.port;
  probe.stop(true);

  const proc = Bun.spawn(['bun', 'run', 'src/server/main.ts'], {
    cwd: join(import.meta.dir, '..', '..'),
    env: {
      ...process.env,
      TASK_ORCHESTRATOR_HOME: home,
      PORT: String(port),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  const decoder = new TextDecoder();
  let stderrBuf = '';

  async function waitForListening(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const reader = proc.stderr.getReader();
    try {
      while (Date.now() < deadline) {
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise<{ value: undefined; done: false }>((resolve) =>
            setTimeout(() => resolve({ value: undefined, done: false }), 250)
          ),
        ]);
        if (done) break;
        if (value) {
          stderrBuf += decoder.decode(value, { stream: true });
          if (stderrBuf.includes('listening on')) {
            return;
          }
        }
      }
      throw new Error(
        `entrypoint did not log "listening on" within ${timeoutMs}ms; stderr so far:\n${stderrBuf}`
      );
    } finally {
      reader.releaseLock();
    }
  }

  try {
    await waitForListening(20000);
    const res = await fetch(`http://localhost:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  } finally {
    proc.kill();
    await proc.exited;
    rmSync(home, { recursive: true, force: true });
  }
}, 30000);
