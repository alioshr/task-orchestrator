import { describe, it, expect, beforeEach } from 'bun:test';
import { db, transaction } from '../db/client';
import { Priority } from '../domain/types';
import { createTask } from './tasks';

// Proves the v4 ACID fix: repo writes use SAVEPOINTs (not raw BEGIN
// TRANSACTION), so they compose inside a single outer transaction() —
// the prerequisite for composeStory to be atomic instead of relying on
// best-effort compensation.

beforeEach(() => {
  db.run('DELETE FROM sections');
  db.run('DELETE FROM tasks');
  db.run('DELETE FROM features');
  db.run('DELETE FROM projects');
});

function newTask(title: string) {
  return createTask({
    title,
    summary: 'summary',
    priority: Priority.MEDIUM,
    complexity: 1,
  });
}

function taskCount(): number {
  const row = db.query('SELECT COUNT(*) AS n FROM tasks').get() as { n: number };
  return row.n;
}

describe('repo writes compose inside one transaction', () => {
  it('commits multiple repo writes wrapped in a single outer transaction', () => {
    transaction(() => {
      expect(newTask('A').success).toBe(true);
      expect(newTask('B').success).toBe(true);
    });

    expect(taskCount()).toBe(2);
  });

  it('rolls back a released inner write when the outer transaction later fails (true ACID)', () => {
    expect(() =>
      transaction(() => {
        // Inner SAVEPOINT is released here — looks committed locally...
        expect(newTask('A').success).toBe(true);
        // ...but the outer transaction has not committed yet.
        throw new Error('boom after first write');
      })
    ).toThrow('boom after first write');

    // Outer ROLLBACK must undo the released savepoint: zero rows persisted.
    expect(taskCount()).toBe(0);
  });
});
