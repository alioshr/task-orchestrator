import { describe, it, expect } from 'bun:test';
import { normalizeUuid, buildPaginationClause } from './base';

describe('normalizeUuid', () => {
  it('strips dashes and lowercases a dashed RFC-4122 UUID to the dashless DB form', () => {
    expect(normalizeUuid('123E4567-E89B-12D3-A456-426614174000')).toBe(
      '123e4567e89b12d3a456426614174000'
    );
  });

  it('leaves an already-dashless lowercase id unchanged', () => {
    expect(normalizeUuid('123e4567e89b12d3a456426614174000')).toBe(
      '123e4567e89b12d3a456426614174000'
    );
  });
});

describe('buildPaginationClause', () => {
  it('uses defaults (LIMIT 20 OFFSET 0) when params are omitted', () => {
    expect(buildPaginationClause({})).toBe(' LIMIT 20 OFFSET 0');
  });

  it('floors fractional values to integers', () => {
    expect(buildPaginationClause({ limit: 5.9, offset: 2.9 })).toBe(' LIMIT 5 OFFSET 2');
  });

  it('clamps negative values to zero', () => {
    expect(buildPaginationClause({ limit: -10, offset: -3 })).toBe(' LIMIT 0 OFFSET 0');
  });

  it('coerces non-finite / non-numeric input to safe defaults (no SQL injection)', () => {
    const clause = buildPaginationClause({ limit: '5; DROP TABLE tasks' as any, offset: NaN as any });
    expect(clause).not.toContain('DROP');
    expect(clause).toMatch(/^ LIMIT \d+ OFFSET \d+$/);
  });
});
