import { describe, it, expect } from 'bun:test';
import { parseArgv } from './parse';

describe('parseArgv', () => {
  it('splits leading positionals from --flags', () => {
    expect(parseArgv(['task', 'next', '--project', 'p1'])).toEqual({
      positionals: ['task', 'next'],
      flags: { project: 'p1' },
    });
  });

  it('treats a --flag with no value (or followed by another flag) as boolean true', () => {
    expect(parseArgv(['status', '--pretty'])).toEqual({
      positionals: ['status'],
      flags: { pretty: true },
    });
    expect(parseArgv(['story', 'plan', '--pretty', '--file', 'x.json'])).toEqual({
      positionals: ['story', 'plan'],
      flags: { pretty: true, file: 'x.json' },
    });
  });

  it('keeps positionals that appear after flags (e.g. an id)', () => {
    expect(parseArgv(['task', 'context', 'abc123'])).toEqual({
      positionals: ['task', 'context', 'abc123'],
      flags: {},
    });
  });

  it('supports --key=value form', () => {
    expect(parseArgv(['task', 'next', '--project=p2'])).toEqual({
      positionals: ['task', 'next'],
      flags: { project: 'p2' },
    });
  });
});
