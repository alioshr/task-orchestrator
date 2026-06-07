import { describe, it, expect, afterEach } from 'bun:test';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { editInEditor, resolveEditor } from './editor';

const saved = { EDITOR: process.env.EDITOR, VISUAL: process.env.VISUAL };
afterEach(() => {
  process.env.EDITOR = saved.EDITOR;
  process.env.VISUAL = saved.VISUAL;
});

describe('resolveEditor', () => {
  it('prefers VISUAL, then EDITOR, then vi', () => {
    expect(resolveEditor({ VISUAL: 'nvim', EDITOR: 'nano' })).toBe('nvim');
    expect(resolveEditor({ EDITOR: 'nano' })).toBe('nano');
    expect(resolveEditor({})).toBe('vi');
  });
});

describe('editInEditor', () => {
  it('runs $EDITOR on the content and returns the edited file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orch-ed-test-'));
    const script = join(dir, 'fake-editor.sh');
    writeFileSync(script, '#!/bin/sh\nprintf "title: Edited\\n" > "$1"\n');
    chmodSync(script, 0o755);

    process.env.VISUAL = '';
    process.env.EDITOR = script;
    try {
      const out = editInEditor('title: Original\n');
      expect(out).toContain('title: Edited');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
