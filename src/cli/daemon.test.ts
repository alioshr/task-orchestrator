import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { isProcessAlive, getDaemon, serveArgsFor } from './daemon';
import { writeRunfile, runfilePath } from './runfile';

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'to-daemon-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

// A pid far above macOS pid_max — guaranteed not to map to a live process.
const DEAD_PID = 999999;

describe('isProcessAlive', () => {
  it('returns true for the current process', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it('returns false for a non-existent pid', () => {
    expect(isProcessAlive(DEAD_PID)).toBe(false);
  });
});

describe('serveArgsFor', () => {
  it('dev (bun run): forwards the real script path to the bun runtime', () => {
    expect(serveArgsFor('/home/.bun/bin/bun', '/repo/src/cli/main.ts')).toEqual([
      '/home/.bun/bin/bun',
      '/repo/src/cli/main.ts',
      '__serve',
    ]);
  });

  it('compiled binary: re-execs the binary alone (bunfs main is a virtual path)', () => {
    expect(serveArgsFor('/usr/local/bin/orchestrator', '/$bunfs/root/orchestrator')).toEqual([
      '/usr/local/bin/orchestrator',
      '__serve',
    ]);
  });
});

describe('getDaemon', () => {
  it('returns null when no runfile exists', () => {
    expect(getDaemon(home)).toBeNull();
  });

  it('returns the run info when the recorded pid is alive', () => {
    writeRunfile(home, { pid: process.pid, port: 3000, startedAt: 'x' });
    expect(getDaemon(home)).toEqual({ pid: process.pid, port: 3000, startedAt: 'x' });
  });

  it('treats a runfile with a dead pid as stale: returns null and clears it', () => {
    writeRunfile(home, { pid: DEAD_PID, port: 3000, startedAt: 'x' });
    expect(getDaemon(home)).toBeNull();
    expect(existsSync(runfilePath(home))).toBe(false);
  });
});
