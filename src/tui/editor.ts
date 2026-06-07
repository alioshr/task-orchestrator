// Spawn the user's $EDITOR (neovim for our target user) on a string, blocking
// until they save & quit, and return the edited text. The Ink raw-mode dance
// lives in App; this module is just the temp-file + spawn glue, so it is
// testable by pointing $EDITOR at a script.

import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export function resolveEditor(env: Record<string, string | undefined> = process.env): string {
  return env.VISUAL?.trim() || env.EDITOR?.trim() || 'vi';
}

export function editInEditor(content: string, opts: { suffix?: string } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'orch-edit-'));
  const file = join(dir, `card${opts.suffix ?? '.yaml'}`);
  try {
    writeFileSync(file, content);

    // Editor may carry args (e.g. "code --wait"); split on whitespace.
    const argv = resolveEditor().split(/\s+/).filter(Boolean);
    const proc = Bun.spawnSync([...argv, file], {
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (!proc.success) {
      throw new Error(`editor exited with status ${proc.exitCode}`);
    }

    return readFileSync(file, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
