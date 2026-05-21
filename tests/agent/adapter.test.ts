import { describe, it, expect } from 'bun:test';
import { mapBeFailure, type P2aFailureCode } from '../../src/agent/adapter';

describe('mapBeFailure — BE Result.err code -> P2.a envelope code + HTTP status', () => {
  const cases: Array<{
    label: string;
    input: { beCode?: string; beError: string };
    code: P2aFailureCode;
    status: 422 | 500;
  }> = [
    {
      label: 'NOT_FOUND -> 422 NOT_FOUND',
      input: { beCode: 'NOT_FOUND', beError: 'task not found: x' },
      code: 'NOT_FOUND',
      status: 422,
    },
    {
      label: 'BLOCKED -> 422 TASK_BLOCKED',
      input: { beCode: 'BLOCKED', beError: 'Cannot advance: task is blocked by ...' },
      code: 'TASK_BLOCKED',
      status: 422,
    },
    {
      label: 'INVALID_OPERATION + "terminal state" message -> 422 TASK_TERMINAL',
      input: { beCode: 'INVALID_OPERATION', beError: 'Cannot advance: task is in terminal state CLOSED' },
      code: 'TASK_TERMINAL',
      status: 422,
    },
    {
      label: 'INVALID_OPERATION without terminal-state phrase -> 422 ILLEGAL_TRANSITION',
      input: { beCode: 'INVALID_OPERATION', beError: 'Cannot advance: no next state from CLOSED' },
      code: 'ILLEGAL_TRANSITION',
      status: 422,
    },
    {
      label: 'VALIDATION_ERROR -> 422 VALIDATION_ERROR',
      input: { beCode: 'VALIDATION_ERROR', beError: 'Blocker entity not found: ffff…' },
      code: 'VALIDATION_ERROR',
      status: 422,
    },
    {
      label: 'CONFLICT (leaked past retry) -> 500 INTERNAL',
      input: { beCode: 'CONFLICT', beError: 'Version conflict: expected 1, found 2' },
      code: 'INTERNAL',
      status: 500,
    },
    {
      label: 'INTERNAL_ERROR -> 500 INTERNAL',
      input: { beCode: 'INTERNAL_ERROR', beError: 'kaboom' },
      code: 'INTERNAL',
      status: 500,
    },
    {
      label: 'unknown / missing code -> 500 INTERNAL',
      input: { beCode: undefined, beError: 'no code provided' },
      code: 'INTERNAL',
      status: 500,
    },
  ];

  for (const c of cases) {
    it(c.label, () => {
      const out = mapBeFailure(c.input);
      expect(out.code).toBe(c.code);
      expect(out.status).toBe(c.status);
      expect(out.error).toBe(c.input.beError);
    });
  }
});
