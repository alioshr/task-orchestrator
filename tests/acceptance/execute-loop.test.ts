import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// =============================================================================
// P2.a EXECUTE-LOOP ACCEPTANCE GATE (Task 2.6).
//
// The real success test for P2.a: a skill-only agent, following the
// orchestrator-execute-v2 skill, closes the discover→execute loop in a small
// bounded HTTP call count and produces lifecycle transitions equivalent to the
// MCP `advance` path — without the GUI reimplementing any selection or
// lifecycle policy.
//
// Like Phase 1's gate, this runs OUT OF PROCESS against a real ephemeral
// server with a fresh TASK_ORCHESTRATOR_HOME. Provisioning (project + planned
// story) is done via the BE directly via `bun -e` subprocesses (no `import`
// of @allpepper/task-orchestrator in this file: the bun:test preload has
// already bound db/client to its own home in THIS process, so we cannot
// rebind it here).
// =============================================================================

interface WireBody {
  success?: boolean;
  code?: string;
  error?: string;
  data?: any;
}

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response('x') });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) throw new Error('could not bind an ephemeral port');
  return port;
}

function beScript(home: string, script: string): string {
  const proc = Bun.spawnSync(['bun', '-e', script], {
    cwd: join(import.meta.dir, '..', '..'),
    env: { ...process.env, TASK_ORCHESTRATOR_HOME: home },
  });
  const out = proc.stdout.toString();
  const errOut = proc.stderr.toString();
  if (proc.exitCode !== 0) {
    throw new Error(
      `bun -e script failed (exit ${proc.exitCode}):\nSTDOUT:\n${out}\nSTDERR:\n${errOut}`
    );
  }
  return out.trim();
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

test(
  'P2.a GATE: skill-only agent closes resolve->next->context->start->complete in <=5 calls; ' +
    'transitions equivalent to MCP advance path',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'tasks-gui-p2a-'));
    const port = freePort();
    let server: { kill: () => Promise<void> } | undefined;

    try {
      // -----------------------------------------------------------------
      // PROVISION: project + planned story OUT OF PROCESS.
      // The project name is unique so /agent/projects/resolve returns
      // exactly one match.
      // -----------------------------------------------------------------
      const projectName = `p2a-accept-proj-${Date.now()}`;
      const projectId = beScript(
        home,
        `
        const { runMigrations } = await import('./src/db/migrate');
        const { initConfig } = await import('./src/config');
        const { createProject } = await import('./src/repos/projects');
        runMigrations();
        initConfig();
        const r = createProject({ name: ${JSON.stringify(projectName)}, summary: 'P2.a acceptance' });
        if (!r.success) { console.error(r.error); process.exit(1); }
        process.stdout.write(r.data.id);
        `
      );
      expect(projectId).toMatch(/[0-9a-f-]{16,}/);

      // -----------------------------------------------------------------
      // Spawn the real server (boot -> migrate -> initConfig ->
      // ensureDefaultTemplates -> serve) against the same temp home.
      // -----------------------------------------------------------------
      server = await startServer(home, port);
      const baseUrl = `http://localhost:${port}`;

      // -----------------------------------------------------------------
      // SETUP (uncounted): plan a one-task story via the Phase 1 macro.
      // The execute loop only needs ONE ready task to drive end-to-end.
      // -----------------------------------------------------------------
      const setupRes = await fetch(`${baseUrl}/agent/stories:plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          story: {
            name: `feature-${Date.now()}`,
            summary: 'a feature for the P2.a gate',
            priority: 'HIGH',
            sections: {
              Problem: 'a problem',
              'Implementation Plan': 'a plan',
            },
          },
          tasks: [
            {
              title: 'do the thing',
              summary: 'do it',
              priority: 'HIGH',
              complexity: 2,
              sections: {
                'Implementation Plan': 'step 1; step 2',
                'Context Files': 'src/whatever.ts',
                Verification: 'bun test does the thing',
              },
            },
          ],
        }),
      });
      expect(setupRes.status).toBe(200);
      const planned = (await setupRes.json()) as WireBody;
      expect(planned.success).toBe(true);
      const plannedTaskId = planned.data.tasks[0].id;

      // -----------------------------------------------------------------
      // ACT AS THE EXECUTE SKILL — count EVERY HTTP call. SKILL.md
      // prescribes exactly resolve → next → context → start → complete
      // (5 calls) for one task.
      // -----------------------------------------------------------------
      let httpCalls = 0;
      async function agentFetch(path: string, init?: RequestInit): Promise<Response> {
        httpCalls += 1;
        return fetch(`${baseUrl}${path}`, init);
      }

      // 1. resolve project by name -> { id }
      const r1 = await agentFetch(`/agent/projects/resolve?name=${encodeURIComponent(projectName)}`);
      expect(r1.status).toBe(200);
      const b1 = (await r1.json()) as WireBody;
      expect(b1.success).toBe(true);
      expect(b1.data.project?.id).toBe(projectId);

      // 2. next task
      const r2 = await agentFetch(`/agent/tasks/next?projectId=${encodeURIComponent(projectId)}`);
      expect(r2.status).toBe(200);
      const b2 = (await r2.json()) as WireBody;
      expect(b2.success).toBe(true);
      expect(b2.data.task?.id).toBe(plannedTaskId);
      expect(b2.data.task.status).toBe('NEW');
      const nextTaskId = b2.data.task.id;

      // 3. context bundle — the agent's instructions
      const r3 = await agentFetch(`/agent/tasks/${nextTaskId}/context`);
      expect(r3.status).toBe(200);
      const b3 = (await r3.json()) as WireBody;
      expect(b3.success).toBe(true);
      expect(b3.data.task.id).toBe(nextTaskId);
      expect(b3.data.task.sections['Implementation Plan']).toBe('step 1; step 2');
      expect(b3.data.feature).not.toBeNull();
      expect(b3.data.project.id).toBe(projectId);

      // 4. start
      const r4 = await agentFetch(`/agent/tasks/${nextTaskId}/start`, { method: 'POST' });
      expect(r4.status).toBe(200);
      const b4 = (await r4.json()) as WireBody;
      expect(b4.success).toBe(true);
      expect(b4.data.task.status).toBe('ACTIVE');
      expect(b4.data.transition).toEqual({ from: 'NEW', to: 'ACTIVE' });

      // 5. complete
      const r5 = await agentFetch(`/agent/tasks/${nextTaskId}/complete`, { method: 'POST' });
      expect(r5.status).toBe(200);
      const b5 = (await r5.json()) as WireBody;
      expect(b5.success).toBe(true);
      expect(b5.data.task.status).toBe('CLOSED');
      expect(b5.data.transition).toEqual({ from: 'ACTIVE', to: 'CLOSED' });

      // --- Bounded call count ---
      expect(httpCalls).toBe(5);

      // -----------------------------------------------------------------
      // Equivalence check OUT OF PROCESS — re-read the task directly via
      // the BE (bypassing the GUI) and confirm CLOSED + version bumped to
      // exactly what the MCP `advance` path would produce (1 -> 2 -> 3).
      // -----------------------------------------------------------------
      const rereadStatus = beScript(
        home,
        `
        const { runMigrations } = await import('./src/db/migrate');
        const { initConfig } = await import('./src/config');
        const { getTask } = await import('./src/repos/tasks');
        runMigrations();
        initConfig();
        const r = getTask(${JSON.stringify(nextTaskId)});
        if (!r.success) { console.error(r.error); process.exit(1); }
        process.stdout.write(JSON.stringify({ status: r.data.status, version: r.data.version }));
        `
      );
      const parsed = JSON.parse(rereadStatus) as { status: string; version: number };
      expect(parsed.status).toBe('CLOSED');
      expect(parsed.version).toBe(3);
    } finally {
      if (server) await server.kill();
      try {
        rmSync(home, { recursive: true, force: true });
      } catch {
        /* best-effort */
      }
    }
  },
  60_000
);
