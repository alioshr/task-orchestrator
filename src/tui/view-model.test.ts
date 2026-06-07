import { describe, it, expect } from 'bun:test';
import { buildRows, filterBoard, type BoardLike } from './view-model';

function board(): BoardLike {
  return {
    project: { id: 'p', name: 'Proj' },
    features: [
      {
        id: 'f1',
        name: 'Auth',
        status: 'ACTIVE',
        priority: 'HIGH',
        version: 3,
        tasks: [
          { id: 't1', title: 'Login', status: 'CLOSED', priority: 'HIGH', version: 1, blockedBy: [] },
          { id: 't2', title: 'Logout', status: 'NEW', priority: 'LOW', version: 1, blockedBy: ['t1'] },
        ],
      },
      {
        id: 'f2',
        name: 'Billing',
        status: 'NEW',
        priority: 'MEDIUM',
        version: 1,
        tasks: [{ id: 't3', title: 'Invoice', status: 'NEW', priority: 'MEDIUM', version: 1, blockedBy: [] }],
      },
    ],
  };
}

describe('buildRows', () => {
  it('shows only feature rows when nothing is expanded', () => {
    const rows = buildRows(board(), new Set());
    expect(rows.map((r) => r.kind)).toEqual(['feature', 'feature']);
    expect(rows.map((r) => (r.kind === 'feature' ? r.name : ''))).toEqual(['Auth', 'Billing']);
  });

  it('inserts task rows under an expanded feature', () => {
    const rows = buildRows(board(), new Set(['f1']));
    expect(rows.map((r) => r.kind)).toEqual(['feature', 'task', 'task', 'feature']);
    const task = rows[1]!;
    expect(task.kind === 'task' && task.title).toBe('Login');
    expect(task.depth).toBe(1);
  });

  it('carries the feature version onto the feature row (for moves)', () => {
    const rows = buildRows(board(), new Set());
    const feat = rows[0]!;
    expect(feat.kind === 'feature' && feat.version).toBe(3);
  });

  it('computes done/total badges and the blocked flag', () => {
    const rows = buildRows(board(), new Set(['f1']));
    const feat = rows[0]!;
    expect(feat.kind === 'feature' && feat.taskCount).toBe(2);
    expect(feat.kind === 'feature' && feat.doneCount).toBe(1); // t1 CLOSED
    const logout = rows[2]!;
    expect(logout.kind === 'task' && logout.blocked).toBe(true); // blockedBy t1
  });
});

describe('filterBoard', () => {
  it('keeps a feature when its name matches', () => {
    const f = filterBoard(board(), 'bill');
    expect(f.features.map((x) => x.name)).toEqual(['Billing']);
  });

  it('keeps only matching tasks when the match is on a task', () => {
    const f = filterBoard(board(), 'logout');
    expect(f.features.map((x) => x.name)).toEqual(['Auth']);
    expect(f.features[0]!.tasks.map((t) => t.title)).toEqual(['Logout']);
  });

  it('returns the board unchanged for an empty query', () => {
    const original = board();
    expect(filterBoard(original, '   ')).toEqual(original);
  });
});
