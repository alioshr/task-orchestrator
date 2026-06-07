import { describe, it, expect } from 'bun:test';
import React from 'react';
import { render } from 'ink-testing-library';
import { BoardView } from './BoardView';
import { buildRows, type BoardLike } from '../view-model';

const board: BoardLike = {
  project: { id: 'p', name: 'Proj' },
  features: [
    {
      id: 'f1',
      name: 'Auth',
      status: 'ACTIVE',
      priority: 'HIGH',
      version: 1,
      tasks: [
        { id: 't1', title: 'Login', status: 'CLOSED', priority: 'HIGH', version: 1, blockedBy: [] },
        { id: 't2', title: 'Logout', status: 'NEW', priority: 'LOW', version: 1, blockedBy: ['t1'] },
      ],
    },
  ],
};

describe('BoardView', () => {
  it('renders the project, features, and (when expanded) tasks with badges', () => {
    const rows = buildRows(board, new Set(['f1']));
    const { lastFrame } = render(
      <BoardView projectName="Proj" rows={rows} selectedIndex={0} />
    );
    const frame = lastFrame()!;
    expect(frame).toContain('Proj');
    expect(frame).toContain('Auth');
    expect(frame).toContain('Login');
    expect(frame).toContain('Logout');
    expect(frame).toContain('1/2'); // doneCount/taskCount
    expect(frame).toContain('CLOSED');
  });

  it('marks the selected row with the pointer', () => {
    const rows = buildRows(board, new Set());
    const { lastFrame } = render(
      <BoardView projectName="Proj" rows={rows} selectedIndex={0} />
    );
    expect(lastFrame()).toContain('❯');
  });

  it('renders an empty-state line when there are no rows', () => {
    const { lastFrame } = render(
      <BoardView projectName="Empty" rows={[]} selectedIndex={0} />
    );
    expect(lastFrame()).toContain('no features');
  });
});
