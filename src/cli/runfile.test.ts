import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  runfilePath,
  readRunfile,
  writeRunfile,
  clearRunfile,
} from './runfile';

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'to-runfile-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('runfile', () => {
  it('round-trips pid + port + startedAt through write/read', () => {
    writeRunfile(home, { pid: 4242, port: 4287, startedAt: '2026-06-06T00:00:00.000Z' });

    const info = readRunfile(home);
    expect(info).toEqual({
      pid: 4242,
      port: 4287,
      startedAt: '2026-06-06T00:00:00.000Z',
    });
  });

  it('returns null when no runfile exists', () => {
    expect(readRunfile(home)).toBeNull();
  });

  it('returns null (not throw) when the runfile is corrupt', () => {
    writeFileSync(runfilePath(home), 'not json{');
    expect(readRunfile(home)).toBeNull();
  });

  it('clearRunfile removes the file and is idempotent', () => {
    writeRunfile(home, { pid: 1, port: 4287, startedAt: 'x' });
    expect(existsSync(runfilePath(home))).toBe(true);

    clearRunfile(home);
    expect(existsSync(runfilePath(home))).toBe(false);

    // idempotent: clearing again does not throw
    expect(() => clearRunfile(home)).not.toThrow();
  });
});
