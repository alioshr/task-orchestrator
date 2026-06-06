import { describe, it, expect } from 'bun:test';
import { unwrapEnvelope } from './api-client';
import { CliError, ExitCode } from './errors';

describe('unwrapEnvelope', () => {
  it('returns data on a success envelope', () => {
    expect(unwrapEnvelope(200, { success: true, data: { id: 'x' } })).toEqual({ id: 'x' });
  });

  it('throws a CliError carrying the API error message and code on failure', () => {
    try {
      unwrapEnvelope(422, { success: false, error: 'name is required', code: 'MISSING_FIELD' });
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      const err = e as CliError;
      expect(err.message).toBe('name is required');
      expect(err.code).toBe('MISSING_FIELD');
      expect(err.exitCode).toBe(ExitCode.API);
    }
  });

  it('falls back to the HTTP status when the body has no error message', () => {
    try {
      unwrapEnvelope(500, {});
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).message).toContain('500');
    }
  });
});
