import { describe, it, expect } from 'bun:test';
import React from 'react';
import { render } from 'ink-testing-library';
import { App } from './App';
import type { TuiClient } from './client';
import type { BoardLike } from './view-model';

const board: BoardLike = {
  project: { id: 'p', name: 'Proj' },
  features: [
    {
      id: 'f1',
      name: 'Auth',
      status: 'ACTIVE',
      priority: 'HIGH',
      tasks: [{ id: 't1', title: 'Login', status: 'NEW', priority: 'HIGH', version: 1, blockedBy: [] }],
    },
  ],
};

function makeClient(over: Partial<TuiClient> = {}): TuiClient {
  return {
    listProjects: async () => [{ id: 'p', name: 'Proj' }],
    fetchBoard: async () => board,
    move: async () => {},
    editTask: async () => {},
    ...over,
  };
}

const tick = () => new Promise((r) => setTimeout(r, 40));

describe('App', () => {
  it('loads and renders the board', async () => {
    const { lastFrame } = render(<App client={makeClient()} projectId="p" projectName="Proj" />);
    await tick();
    expect(lastFrame()).toContain('Auth');
  });

  it('expands a feature on l, revealing its tasks', async () => {
    const { lastFrame, stdin } = render(<App client={makeClient()} projectId="p" projectName="Proj" />);
    await tick();
    expect(lastFrame()).not.toContain('Login');
    stdin.write('l');
    await tick();
    expect(lastFrame()).toContain('Login');
  });

  it('quick-moves the selected task through the client', async () => {
    const calls: Array<{ kind: string; id: string; target: string; version: number }> = [];
    const client = makeClient({
      move: async (kind, id, target, version) => {
        calls.push({ kind, id, target, version });
      },
    });
    const { stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    stdin.write('l'); // expand feature
    await tick();
    stdin.write('j'); // select the task
    await tick();
    stdin.write('x'); // quick-move → CLOSED
    await tick();
    expect(calls).toEqual([{ kind: 'task', id: 't1', target: 'CLOSED', version: 1 }]);
  });
});
