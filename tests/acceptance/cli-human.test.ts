import { test, expect, afterAll } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// =============================================================================
// CLI HUMAN-SURFACE ACCEPTANCE GATE — drives the human/board commands end-to-end
// through the published bin: project list, board, task/feature show, move,
// revert, edit (fields + sections), and granular create. These are the verbs a
// non-TS frontend (or a script) shells out to instead of touching /ui/* HTTP.
// A fresh temp HOME + ephemeral port keeps it isolated from the other gate.
// =============================================================================

const repoRoot = join(import.meta.dir, '..', '..');
const CLI = join(repoRoot, 'src', 'cli', 'main.ts');

const home = mkdtempSync(join(tmpdir(), 'to-cli-human-'));

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response('x') });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) throw new Error('could not bind an ephemeral port');
  return port;
}
const port = freePort();

async function runCli(
  args: string[],
  opts: { stdin?: string } = {}
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(['bun', 'run', CLI, ...args], {
    cwd: repoRoot,
    env: { ...process.env, TASK_ORCHESTRATOR_HOME: home, PORT: String(port) },
    stdin: opts.stdin ? new TextEncoder().encode(opts.stdin) : 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}

// Convenience: parse a command's JSON stdout, asserting exit 0 first.
async function json(args: string[], opts: { stdin?: string } = {}): Promise<any> {
  const r = await runCli(args, opts);
  expect(r.exitCode).toBe(0);
  return JSON.parse(r.stdout);
}

const taskVersion = async (id: string): Promise<number> =>
  (await json(['task', 'show', id])).task.version;
const featureVersion = async (id: string): Promise<number> =>
  (await json(['feature', 'show', id])).feature.version;

afterAll(async () => {
  await runCli(['stop']);
  rmSync(home, { recursive: true, force: true });
});

test('CLI human surface: list/board/show/move/revert/edit/create', async () => {
  await runCli(['start', '--port', String(port)]);

  const projectId = (await json(['project', 'create', '--name', 'Acme', '--summary', 's']))
    .project.id;

  // project list → includes the project we just made
  const list = await json(['project', 'list']);
  expect(list.projects.map((p: any) => p.id)).toContain(projectId);

  // plan a story so we have a feature + a task WITH sections to edit
  const storyFile = join(home, 'story.json');
  writeFileSync(
    storyFile,
    JSON.stringify({
      projectId,
      story: {
        name: 'Auth',
        summary: 'login',
        priority: 'HIGH',
        sections: { Problem: 'p', 'Implementation Plan': 'plan' },
      },
      tasks: [
        {
          title: 'Login',
          summary: 's',
          priority: 'HIGH',
          complexity: 3,
          sections: { 'Implementation Plan': 'orig body', 'Context Files': 'b', Verification: 'c' },
        },
      ],
    })
  );
  const featureId = (await json(['story', 'plan', '--file', storyFile])).feature.id;
  const taskId = (await json(['task', 'next', '--project', projectId])).task.id;

  // board → the feature and its task show up
  const board = await json(['board', projectId]);
  expect(board.features.map((f: any) => f.id)).toContain(featureId);
  expect(board.features[0].tasks.map((t: any) => t.id)).toContain(taskId);

  // task show → task + ordered sections
  const detail = await json(['task', 'show', taskId]);
  expect(detail.task.id).toBe(taskId);
  expect(detail.sections.map((s: any) => s.title)).toContain('Implementation Plan');

  // feature show → feature + its sections
  const fdetail = await json(['feature', 'show', featureId]);
  expect(fdetail.feature.id).toBe(featureId);
  expect(fdetail.sections.map((s: any) => s.title)).toContain('Problem');

  // move NEW → ACTIVE, then revert back to NEW (verified via show)
  let r = await runCli(['task', 'move', taskId, 'ACTIVE', '--version', String(await taskVersion(taskId))]);
  expect(r.exitCode).toBe(0);
  expect((await json(['task', 'show', taskId])).task.status).toBe('ACTIVE');

  r = await runCli(['task', 'revert', taskId, '--version', String(await taskVersion(taskId))]);
  expect(r.exitCode).toBe(0);
  expect((await json(['task', 'show', taskId])).task.status).toBe('NEW');

  // edit fields + a section body (the TUI builds this JSON from its card)
  r = await runCli(['task', 'edit', taskId], {
    stdin: JSON.stringify({
      version: await taskVersion(taskId),
      title: 'Login (renamed)',
      sections: { 'Implementation Plan': 'edited body' },
    }),
  });
  expect(r.exitCode).toBe(0);
  const edited = await json(['task', 'show', taskId]);
  expect(edited.task.title).toBe('Login (renamed)');
  expect(edited.sections.find((s: any) => s.title === 'Implementation Plan').content).toBe(
    'edited body'
  );

  // feature edit (field only)
  r = await runCli(['feature', 'edit', featureId], {
    stdin: JSON.stringify({ version: await featureVersion(featureId), summary: 'updated summary' }),
  });
  expect(r.exitCode).toBe(0);
  expect((await json(['feature', 'show', featureId])).feature.summary).toBe('updated summary');

  // granular create: a new feature + a task under it (no sections)
  const newFeatureId = (
    await json(['feature', 'create', projectId], {
      stdin: JSON.stringify({ name: 'Billing', summary: 'pay', priority: 'LOW' }),
    })
  ).id;
  expect(typeof newFeatureId).toBe('string');

  const newTaskId = (
    await json(['task', 'create', newFeatureId], {
      stdin: JSON.stringify({ title: 'Invoice', summary: 'inv', priority: 'MEDIUM', complexity: 2 }),
    })
  ).id;
  expect(typeof newTaskId).toBe('string');

  // board reflects both features now
  const board2 = await json(['board', projectId]);
  expect(board2.features.map((f: any) => f.id)).toEqual(
    expect.arrayContaining([featureId, newFeatureId])
  );

  await runCli(['stop']);
}, 60000);
