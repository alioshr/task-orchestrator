import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// =============================================================================
// Phase 1 SPIKE ACCEPTANCE GATE (Task 1.6).
//
// This is the actual acceptance test for the whole Phase 1 thesis: a thin skill
// + the coarse `POST /agent/stories:plan` macro lets a skill-only agent plan a
// real 3-task story in <= 3 HTTP calls, producing entities EQUIVALENT to the
// legacy MCP apply_template + manage_sections path (which costs ~75-90 round
// trips for the same story).
//
// Real, no mocks. Everything that touches the BE DB runs OUT OF PROCESS against
// a fresh temp TASK_ORCHESTRATOR_HOME, for two reasons:
//
//   1. The bun:test preload (the bun:test preload) has ALREADY imported the BE in
//      THIS process and bound db/client to ITS temp home. We cannot rebind it.
//      So this test file imports NO @allpepper/task-orchestrator module: it
//      provisions/seeds/reads-back exclusively via `bun -e` subprocesses that
//      inherit our own TASK_ORCHESTRATOR_HOME.
//   2. It mirrors how a real deployment works: the server is its own process;
//      the agent only ever speaks HTTP to it.
//
// Provision -> spawn real server -> ACT as the skill-following agent (exactly
// the ONE call SKILL.md prescribes, fetch wrapped in a counter) -> verify the
// 200 body IS the artifact -> prove BE-level equivalence out-of-process ->
// negative self-correction case. Always kill the server + rm the temp home.
// =============================================================================

interface WireBody {
  success?: boolean;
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

// Free port: bind an ephemeral Bun.serve, read the port, release it, reuse it.
function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response('x') });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) throw new Error('could not bind an ephemeral port');
  return port;
}

// Out-of-process BE call against `home`. The script string inherits
// TASK_ORCHESTRATOR_HOME from env (set in `env` below) and dynamically imports
// the BE AFTER process start, so db/client binds to `home`. Server startup also
// runs migrate/initConfig/ensureDefaultTemplates idempotently — running them
// here too is safe and order-independent. Returns stdout (trimmed).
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
): Promise<{ proc: ReturnType<typeof Bun.spawn>; kill: () => Promise<void> }> {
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
      throw new Error(
        `server did not log "listening on" within 20s; stderr:\n${stderrBuf}`
      );
    }
  } finally {
    reader.releaseLock();
  }

  return {
    proc,
    kill: async () => {
      proc.kill();
      await proc.exited;
    },
  };
}

test(
  'PHASE 1 GATE: skill-only agent plans a real 3-task story in <=3 calls; ' +
    'entities equivalent to MCP apply_template+manage_sections path',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'tasks-gui-accept-'));
    const port = freePort();
    let server: { kill: () => Promise<void> } | undefined;

    try {
      // -------------------------------------------------------------------
      // PROVISION: seed a project OUT OF PROCESS in the fresh temp home.
      // (Phase 1 has NO project create/resolve endpoint — a projectId is
      // simply provided to the agent. We mint one via the BE directly.)
      // -------------------------------------------------------------------
      const projectId = beScript(
        home,
        `
        const { runMigrations } = await import('./src/db/migrate');
        const { initConfig } = await import('./src/config');
        const { createProject } = await import('./src/repos/projects');
        runMigrations();
        initConfig();
        const r = createProject({ name: 'spike-accept-proj', summary: 'phase 1 acceptance project' });
        if (!r.success) { console.error(r.error); process.exit(1); }
        process.stdout.write(r.data.id);
        `
      );
      expect(projectId).toMatch(/[0-9a-f-]{16,}/);

      // -------------------------------------------------------------------
      // Spawn the REAL server (own boot -> migrate -> initConfig ->
      // ensureDefaultTemplates -> serve) against the same temp home.
      // -------------------------------------------------------------------
      server = await startServer(home, port);
      const baseUrl = `http://localhost:${port}`;

      // -------------------------------------------------------------------
      // Count EVERY HTTP request the "agent" makes to the server. A
      // skill-only agent following SKILL.md makes EXACTLY ONE call: the
      // macro. SKILL.md explicitly says the 200 body IS the verification
      // artifact (no read endpoint exists in Phase 1) so there is no
      // verify call; a projectId is provided so there is no resolve call.
      // -------------------------------------------------------------------
      let httpCalls = 0;
      async function agentFetch(
        path: string,
        init: RequestInit
      ): Promise<Response> {
        httpCalls += 1;
        return fetch(`${baseUrl}${path}`, init);
      }

      // ===================================================================
      // ACT AS THE SKILL-FOLLOWING AGENT — the single macro call SKILL.md
      // prescribes. Realistic 3-task story; valid gui:default section
      // titles; HIGH|MEDIUM|LOW; one {from,to,BLOCKS} dependency.
      // ===================================================================
      const featureName = `Payment failure notifications ${Date.now()}`;
      const planBody = {
        projectId,
        story: {
          name: featureName,
          summary: 'Notify customers and on-call when a payment fails.',
          priority: 'HIGH',
          sections: {
            Problem:
              'Failed payments are silently dropped; customers are not told and on-call has no signal.',
            'Implementation Plan':
              'Add a failure hook on the payment processor, fan out to email + pager, record an audit row.',
            'Context Files': 'src/payments/processor.ts, src/notify/index.ts',
          },
        },
        tasks: [
          {
            title: 'Add payment-failure detection hook',
            summary: 'Detect and classify a failed payment at the processor boundary.',
            priority: 'HIGH',
            complexity: 3,
            sections: {
              'Implementation Plan':
                'Wrap processor.charge() result; on decline/error emit a PaymentFailed event.',
              'Context Files': 'src/payments/processor.ts',
              Verification: 'bun test payments; assert PaymentFailed emitted on decline.',
            },
          },
          {
            title: 'Fan out failure notifications',
            summary: 'Send email + pager on PaymentFailed.',
            priority: 'MEDIUM',
            complexity: 4,
            sections: {
              'Implementation Plan':
                'Subscribe to PaymentFailed; send templated email and page on-call.',
              'Context Files': 'src/notify/index.ts',
              Verification: 'bun test notify; assert both channels invoked once.',
            },
          },
          {
            title: 'Record payment-failure audit trail',
            summary: 'Persist an auditable row per failure.',
            priority: 'LOW',
            complexity: 2,
            sections: {
              'Implementation Plan':
                'On PaymentFailed insert an immutable audit row with reason + correlation id.',
              'Context Files': 'src/payments/audit.ts',
              Verification: 'bun test audit; assert one row per failure with reason set.',
            },
          },
        ],
        dependencies: [{ fromTaskIndex: 0, toTaskIndex: 1, type: 'BLOCKS' }],
      };

      const res = await agentFetch('/agent/stories:plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(planBody),
      });

      // --- Success Criterion 1: <= 3 calls (the skill prescribes exactly 1) ---
      expect(httpCalls).toBeLessThanOrEqual(3);
      expect(httpCalls).toBe(1);

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/json');
      const body = (await res.json()) as WireBody;
      expect(body.success).toBe(true);

      // --- The 200 body IS the verification artifact (no extra read call) ---
      const data = body.data;
      if (data === undefined) throw new Error('expected data on 200');
      expect(data.feature.name).toBe(featureName);
      expect(data.tasks).toHaveLength(3);
      expect(data.tasks[0]!.title).toBe('Add payment-failure detection hook');
      expect(data.tasks[1]!.title).toBe('Fan out failure notifications');
      expect(data.tasks[2]!.title).toBe('Record payment-failure audit trail');
      expect(data.templateIdsUsed.feature).toBeTruthy();
      expect(data.templateIdsUsed.task).toBeTruthy();
      // Story optional 'Context Files' WAS supplied -> not left empty.
      expect(data.sectionsLeftEmpty.feature).toEqual([]);
      // Each task left both optional sections empty.
      expect(data.sectionsLeftEmpty.task['0']).toEqual([
        'Dependencies and Constraints',
        'Recommended Agent',
      ]);

      const featureId = data.feature.id;
      const taskIds = data.tasks.map((t) => t.id);
      const usedFeatureTpl = data.templateIdsUsed.feature;
      const usedTaskTpl = data.templateIdsUsed.task;

      // ===================================================================
      // EQUIVALENCE TO THE MCP apply_template + manage_sections PATH.
      // Read back OUT OF PROCESS via the BE repos (same temp home). The
      // macro internally uses the very same BE applyTemplate +
      // section-write primitives the MCP path uses; we assert the concrete
      // resulting state to demonstrate equivalence:
      //   - feature carries EXACTLY the gui:default Story template sections
      //   - each task carries EXACTLY the gui:default Task template sections
      //   - every REQUIRED section holds the content the agent sent
      //   - the dependency landed in the blocked task's blockedBy
      // ===================================================================
      const readback = beScript(
        home,
        `
        const { runMigrations } = await import('./src/db/migrate');
        const { initConfig } = await import('./src/config');
        const { getSections } = await import('./src/repos/sections');
        const { getTask } = await import('./src/repos/tasks');
        const { EntityType } = await import('./src/domain/types');
        runMigrations();
        initConfig();
        const featSecs = getSections(${JSON.stringify(featureId)}, EntityType.FEATURE);
        if (!featSecs.success) { console.error(featSecs.error); process.exit(1); }
        const taskIds = ${JSON.stringify(taskIds)};
        const tasks = [];
        for (const id of taskIds) {
          const secs = getSections(id, EntityType.TASK);
          if (!secs.success) { console.error(secs.error); process.exit(1); }
          const t = getTask(id);
          if (!t.success) { console.error(t.error); process.exit(1); }
          tasks.push({
            id,
            blockedBy: t.data.blockedBy,
            sections: secs.data.map((s) => ({ title: s.title, content: s.content })),
          });
        }
        process.stdout.write(JSON.stringify({
          feature: featSecs.data.map((s) => ({ title: s.title, content: s.content })),
          tasks,
        }));
        `
      );
      const re = JSON.parse(readback) as {
        feature: Array<{ title: string; content: string }>;
        tasks: Array<{
          id: string;
          blockedBy: string[];
          sections: Array<{ title: string; content: string }>;
        }>;
      };

      // Feature: EXACTLY the gui:default Story template's 3 sections.
      const featTitles = re.feature.map((s) => s.title).sort();
      expect(featTitles).toEqual(
        ['Context Files', 'Implementation Plan', 'Problem'].sort()
      );
      const featByTitle = new Map(re.feature.map((s) => [s.title, s.content]));
      expect(featByTitle.get('Problem')).toBe(
        planBody.story.sections.Problem
      );
      expect(featByTitle.get('Implementation Plan')).toBe(
        planBody.story.sections['Implementation Plan']
      );
      expect(featByTitle.get('Context Files')).toBe(
        planBody.story.sections['Context Files']
      );

      // Each task: EXACTLY the gui:default Task template's 5 sections, with
      // every required section populated with the agent-sent content.
      const expectedTaskTitles = [
        'Context Files',
        'Dependencies and Constraints',
        'Implementation Plan',
        'Recommended Agent',
        'Verification',
      ].sort();
      for (let i = 0; i < 3; i++) {
        const t = re.tasks[i]!;
        expect(t.sections.map((s) => s.title).sort()).toEqual(
          expectedTaskTitles
        );
        const byTitle = new Map(t.sections.map((s) => [s.title, s.content]));
        const sent = planBody.tasks[i]!.sections;
        expect(byTitle.get('Implementation Plan')).toBe(
          sent['Implementation Plan']
        );
        expect(byTitle.get('Context Files')).toBe(sent['Context Files']);
        expect(byTitle.get('Verification')).toBe(sent.Verification);
      }

      // Dependency: task0 BLOCKS task1 -> task1.blockedBy contains task0.id.
      expect(re.tasks[1]!.blockedBy).toContain(taskIds[0]!);
      expect(re.tasks[0]!.blockedBy).not.toContain(taskIds[1]!);

      // ===================================================================
      // NEGATIVE / SELF-CORRECTION CASE: one call with a bogus section
      // title -> 422 UNKNOWN_SECTION carrying details.allowedSectionTitles
      // (this is exactly what lets a skill-only agent self-correct WITHOUT
      // any read endpoint, keeping the whole loop within <=3 calls). And
      // zero residue (validate-before-write: nothing persisted).
      // ===================================================================
      const badFeatureName = `Bad sectioned story ${Date.now()}`;
      const negRes = await agentFetch('/agent/stories:plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          story: {
            name: badFeatureName,
            summary: 's',
            priority: 'HIGH',
            sections: {
              Problem: 'p',
              'Implementation Plan': 'ip',
              'Totally Bogus Section': 'should be rejected',
            },
          },
          tasks: [
            {
              title: `neg-task ${Date.now()}`,
              summary: 's',
              priority: 'HIGH',
              complexity: 2,
              sections: {
                'Implementation Plan': 'ip',
                'Context Files': 'cf',
                Verification: 'v',
              },
            },
          ],
        }),
      });
      expect(negRes.status).toBe(422);
      const negBody = (await negRes.json()) as WireBody;
      expect(negBody.success).toBe(false);
      expect(negBody.code).toBe('UNKNOWN_SECTION');
      expect(negBody.details?.entity).toBe('feature');
      expect(negBody.details?.unknownSectionKeys).toEqual([
        'Totally Bogus Section',
      ]);
      // The self-correction payload: the allowed set so the agent can fix
      // its next (still within budget) call without any read endpoint.
      expect(negBody.details?.allowedSectionTitles).toBeDefined();
      expect(negBody.details?.allowedSectionTitles).toEqual(
        expect.arrayContaining(['Problem', 'Implementation Plan', 'Context Files'])
      );

      // Zero residue: the bad story was NEVER created (validate-before-write).
      const residue = beScript(
        home,
        `
        const { runMigrations } = await import('./src/db/migrate');
        const { initConfig } = await import('./src/config');
        const { searchFeatures } = await import('./src/repos/features');
        runMigrations();
        initConfig();
        const r = searchFeatures({ query: ${JSON.stringify(badFeatureName)} });
        if (!r.success) { console.error(r.error); process.exit(1); }
        process.stdout.write(String(r.data.some((f) => f.name === ${JSON.stringify(badFeatureName)})));
        `
      );
      expect(residue).toBe('false');

      // Total HTTP calls across the entire agent interaction (plan +
      // negative) stayed within the <=3 budget.
      expect(httpCalls).toBeLessThanOrEqual(3);
    } finally {
      if (server) await server.kill();
      rmSync(home, { recursive: true, force: true });
    }
  },
  60000
);
