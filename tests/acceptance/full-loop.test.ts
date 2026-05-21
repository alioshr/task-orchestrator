import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// =============================================================================
// v4.0 SELF-CONTAINED HTTP ACCEPTANCE GATE.
//
// Proves the consolidated, MCP-free orchestrator is fully driveable over HTTP
// with NO out-of-band seeding (no `bun -e`, no in-process BE import): a real
// out-of-process server, a fresh temp HOME, and ONLY HTTP calls —
//   POST /agent/projects          (seed a project)
//   POST /agent/stories:plan      (plan a 1-task story in one macro call)
//   GET  /agent/tasks/next        (discover)
//   GET  /agent/tasks/:id/context (read bundle)
//   POST /agent/tasks/:id/start   (NEW -> ACTIVE)
//   POST /agent/tasks/:id/complete(ACTIVE -> CLOSED)
//   GET  /agent/tasks/:id/context (re-read confirms CLOSED, version bumped)
// =============================================================================

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response('x') });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) throw new Error('could not bind an ephemeral port');
  return port;
}

async function startServer(
  home: string,
  port: number
): Promise<{ kill: () => Promise<void> }> {
  const proc = Bun.spawn(['bun', 'run', 'src/server/main.ts'], {
    cwd: join(import.meta.dir, '..', '..'),
    env: { ...process.env, TASK_ORCHESTRATOR_HOME: home, PORT: String(port) },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  const decoder = new TextDecoder();
  let stderrBuf = '';
  const reader = proc.stderr.getReader();
  const deadline = Date.now() + 20000;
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
        if (stderrBuf.includes('listening on')) break;
      }
    }
    if (!stderrBuf.includes('listening on')) {
      throw new Error(`server did not log "listening on" within 20s; stderr:\n${stderrBuf}`);
    }
  } finally {
    reader.releaseLock();
  }

  return {
    kill: async () => {
      proc.kill();
      await proc.exited;
    },
  };
}

interface WireBody {
  success?: boolean;
  code?: string;
  error?: string;
  data?: any;
}

test(
  'v4 GATE: create project -> plan story -> execute loop, all over HTTP, no seeding',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'tasks-v4-full-'));
    const port = freePort();
    const base = `http://localhost:${port}`;
    let server: { kill: () => Promise<void> } | undefined;

    try {
      server = await startServer(home, port);

      // 1. Seed a project over HTTP — the gap v4 closed.
      const projectName = `v4-full-${Date.now()}`;
      const createRes = await fetch(`${base}/agent/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: projectName, summary: 'v4 self-contained acceptance' }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as WireBody;
      const projectId = created.data.project.id as string;
      expect(typeof projectId).toBe('string');

      // 2. Plan a one-task story in ONE macro call.
      const taskTitle = `v4-task-${Date.now()}`;
      const planRes = await fetch(`${base}/agent/stories:plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          story: {
            name: `v4-story-${Date.now()}`,
            summary: 'story summary',
            priority: 'HIGH',
            sections: { Problem: 'p', 'Implementation Plan': 'ip' },
          },
          tasks: [
            {
              title: taskTitle,
              summary: 's',
              priority: 'HIGH',
              complexity: 1,
              sections: {
                'Implementation Plan': 'do it',
                'Context Files': 'src/x.ts',
                Verification: 'bun test',
              },
            },
          ],
        }),
      });
      expect(planRes.status).toBe(200);
      const planned = (await planRes.json()) as WireBody;
      expect(planned.success).toBe(true);
      const plannedTaskId = planned.data.tasks[0].id as string;

      // 3. Discover the next task via resolve + next.
      const resolveRes = await fetch(
        `${base}/agent/projects/resolve?name=${encodeURIComponent(projectName)}`
      );
      expect(resolveRes.status).toBe(200);
      const resolved = (await resolveRes.json()) as WireBody;
      expect(resolved.data.project.id).toBe(projectId);

      const nextRes = await fetch(`${base}/agent/tasks/next?projectId=${projectId}`);
      expect(nextRes.status).toBe(200);
      const next = (await nextRes.json()) as WireBody;
      expect(next.data.task.id).toBe(plannedTaskId);
      const taskId = next.data.task.id as string;

      // 4. Read context.
      const ctxRes = await fetch(`${base}/agent/tasks/${taskId}/context`);
      expect(ctxRes.status).toBe(200);
      const ctx = (await ctxRes.json()) as WireBody;
      expect(ctx.data.task.id).toBe(taskId);
      expect(ctx.data.task.sections['Implementation Plan']).toBe('do it');

      // 5. start -> complete.
      const startRes = await fetch(`${base}/agent/tasks/${taskId}/start`, { method: 'POST' });
      expect(startRes.status).toBe(200);
      const completeRes = await fetch(`${base}/agent/tasks/${taskId}/complete`, { method: 'POST' });
      expect(completeRes.status).toBe(200);

      // 6. Re-read over HTTP confirms terminal state.
      const finalRes = await fetch(`${base}/agent/tasks/${taskId}/context`);
      expect(finalRes.status).toBe(200);
      const final = (await finalRes.json()) as WireBody;
      expect(final.data.task.status).toBe('CLOSED');
      expect(final.data.task.version).toBe(3); // NEW(1) -> ACTIVE(2) -> CLOSED(3)
    } finally {
      if (server) await server.kill();
      rmSync(home, { recursive: true, force: true });
    }
  },
  30000
);
