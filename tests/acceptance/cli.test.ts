import { test, expect, afterAll } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// =============================================================================
// CLI ACCEPTANCE GATE — drives the orchestrator end-to-end through the PUBLISHED
// bin (src/cli/main.ts), not in-process. Proves the singleton daemon lifecycle
// (start/status/stop), the daemon-down error contract, and that the thin HTTP
// forwarders chain a real workflow: create project -> plan story -> next task
// -> start task. A fresh temp HOME + ephemeral port keeps it isolated.
// =============================================================================

const repoRoot = join(import.meta.dir, '..', '..');
const CLI = join(repoRoot, 'src', 'cli', 'main.ts');

const home = mkdtempSync(join(tmpdir(), 'to-cli-'));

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

afterAll(async () => {
  await runCli(['stop']);
  rmSync(home, { recursive: true, force: true });
});

test('full CLI lifecycle + workflow over the daemon', async () => {
  // status while down → exit 0, running:false
  let r = await runCli(['status']);
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({ running: false });

  // a forwarder while down → proper DAEMON_DOWN error, exit 3
  r = await runCli(['task', 'next', '--project', 'whatever']);
  expect(r.exitCode).toBe(3);
  expect(r.stderr.toLowerCase()).toContain('not running');

  // start → exit 0, daemon up
  r = await runCli(['start', '--port', String(port)]);
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout).port).toBe(port);

  // start again → idempotent (already running)
  r = await runCli(['start', '--port', String(port)]);
  expect(r.exitCode).toBe(0);
  expect(r.stderr).toContain('already running');

  // status → running:true
  r = await runCli(['status']);
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout).running).toBe(true);

  // create project
  r = await runCli(['project', 'create', '--name', 'CLI Proj', '--summary', 'via cli']);
  expect(r.exitCode).toBe(0);
  const projectId = JSON.parse(r.stdout).project.id;
  expect(typeof projectId).toBe('string');

  // a proper API error propagates: missing required flag → usage exit 2
  r = await runCli(['project', 'create', '--name', 'no summary']);
  expect(r.exitCode).toBe(2);

  // plan a story from a JSON file
  const storyFile = join(home, 'story.json');
  writeFileSync(
    storyFile,
    JSON.stringify({
      projectId,
      story: {
        name: 'CLI Story',
        summary: 's',
        priority: 'HIGH',
        sections: { Problem: 'p', 'Implementation Plan': 'plan' },
      },
      tasks: [
        {
          title: 'CLI Task 0',
          summary: 's0',
          priority: 'HIGH',
          complexity: 3,
          sections: { 'Implementation Plan': 'a', 'Context Files': 'b', Verification: 'c' },
        },
      ],
    })
  );
  r = await runCli(['story', 'plan', '--file', storyFile]);
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout).feature.name).toBe('CLI Story');

  // next task for the project → the task we just planned
  r = await runCli(['task', 'next', '--project', projectId]);
  expect(r.exitCode).toBe(0);
  const next = JSON.parse(r.stdout);
  expect(next.task).not.toBeNull();
  const taskId = next.task.id;

  // start the task → NEW -> ACTIVE
  r = await runCli(['task', 'start', taskId]);
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout).task.status).toBe('ACTIVE');

  // stop → exit 0
  r = await runCli(['stop']);
  expect(r.exitCode).toBe(0);

  // status after stop → running:false
  r = await runCli(['status']);
  expect(JSON.parse(r.stdout)).toEqual({ running: false });
}, 30000);
