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
      version: 2,
      tasks: [{ id: 't1', title: 'Login', status: 'NEW', priority: 'HIGH', version: 1, blockedBy: [] }],
    },
  ],
};

function makeClient(over: Partial<TuiClient> = {}): TuiClient {
  return {
    listProjects: async () => [{ id: 'p', name: 'Proj' }],
    fetchBoard: async () => board,
    fetchTaskDetail: async (id) => ({
      task: { id, title: 'Login', status: 'NEW', priority: 'HIGH', version: 1, summary: 'log in' },
      sections: [{ title: 'Implementation Plan', usageDescription: 'how', content: 'plan body', ordinal: 0 }],
    }),
    fetchFeatureDetail: async (id) => ({
      feature: { id, name: 'Auth', status: 'ACTIVE', priority: 'HIGH', version: 2, summary: 'authy' },
      sections: [{ title: 'Overview', usageDescription: 'why', content: 'auth body', ordinal: 0 }],
    }),
    move: async () => ({}),
    revert: async () => {},
    editTask: async () => {},
    editFeature: async () => {},
    createFeature: async () => ({ id: 'f-new' }),
    createTask: async () => ({ id: 't-new' }),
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

  it('filters the board by typed query', async () => {
    const twoFeatures: BoardLike = {
      project: { id: 'p', name: 'Proj' },
      features: [
        { id: 'f1', name: 'Auth', status: 'ACTIVE', priority: 'HIGH', version: 1, tasks: [] },
        { id: 'f2', name: 'Billing', status: 'NEW', priority: 'LOW', version: 1, tasks: [] },
      ],
    };
    const client = makeClient({ fetchBoard: async () => twoFeatures });
    const { lastFrame, stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    expect(lastFrame()).toContain('Auth');
    expect(lastFrame()).toContain('Billing');

    stdin.write('/');
    await tick();
    stdin.write('bil');
    await tick();

    expect(lastFrame()).toContain('Billing');
    expect(lastFrame()).not.toContain('Auth');
  });

  it('opens a task detail (with sections) on l, and h returns to the board', async () => {
    const { lastFrame, stdin } = render(<App client={makeClient()} projectId="p" projectName="Proj" />);
    await tick();
    stdin.write('l'); // expand feature
    await tick();
    stdin.write('j'); // select the task
    await tick();
    stdin.write('l'); // open detail
    await tick();
    expect(lastFrame()).toContain('Implementation Plan');
    expect(lastFrame()).toContain('plan body');

    stdin.write('h'); // back to board
    await tick();
    expect(lastFrame()).not.toContain('plan body');
    expect(lastFrame()).toContain('Auth');
  });

  it('creates a feature via n (editor injected)', async () => {
    const calls: Array<{ projectId: string; fields: Record<string, unknown> }> = [];
    const client = makeClient({
      createFeature: async (projectId, fields) => {
        calls.push({ projectId, fields });
        return { id: 'f-new' };
      },
    });
    const editText = () => 'name: Payments\npriority: HIGH\nsummary: money\ndescription:\n';
    const { stdin } = render(
      <App client={client} projectId="p" projectName="Proj" editText={editText} />
    );
    await tick();
    stdin.write('n');
    await tick();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.projectId).toBe('p');
    expect(calls[0]!.fields).toMatchObject({ name: 'Payments', priority: 'HIGH', summary: 'money' });
  });

  it('cancels feature creation when the name is left blank', async () => {
    const calls: unknown[] = [];
    const client = makeClient({
      createFeature: async () => {
        calls.push(1);
        return { id: 'f-new' };
      },
    });
    const editText = () => 'name:\npriority: MEDIUM\nsummary:\n';
    const { stdin } = render(
      <App client={client} projectId="p" projectName="Proj" editText={editText} />
    );
    await tick();
    stdin.write('n');
    await tick();
    expect(calls).toHaveLength(0);
  });

  it('creates a task under the selected feature via + (editor injected)', async () => {
    const calls: Array<{ featureId: string; fields: Record<string, unknown> }> = [];
    const client = makeClient({
      createTask: async (featureId, fields) => {
        calls.push({ featureId, fields });
        return { id: 't-new' };
      },
    });
    const editText = () => 'title: Refund\npriority: LOW\ncomplexity: 2\nsummary: refunds\ndescription:\n';
    const { stdin } = render(
      <App client={client} projectId="p" projectName="Proj" editText={editText} />
    );
    await tick();
    // selectedIndex 0 is the feature row by default.
    stdin.write('+');
    await tick();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.featureId).toBe('f1');
    expect(calls[0]!.fields).toMatchObject({ title: 'Refund', priority: 'LOW', complexity: 2 });
  });

  it('edits a task section body through the card and sends it to editTask', async () => {
    const calls: Array<{
      id: string;
      fields: Record<string, unknown>;
      version: number;
      sections?: Record<string, string>;
    }> = [];
    let shown = '';
    const client = makeClient({
      editTask: async (id, fields, version, sections) => {
        calls.push({ id, fields, version, sections });
      },
    });
    // The injected editor sees the card, rewrites the section body.
    const editText = (initial: string) => {
      shown = initial;
      return initial.replace('plan body', 'NEW plan body');
    };
    const { stdin } = render(
      <App client={client} projectId="p" projectName="Proj" editText={editText} />
    );
    await tick();
    stdin.write('l'); // expand feature
    await tick();
    stdin.write('j'); // select the task
    await tick();
    stdin.write('e'); // edit card
    await tick();

    // the card handed to the editor carries the section heading + body
    expect(shown).toContain('## Implementation Plan');
    expect(shown).toContain('plan body');
    // and the edited section content reaches editTask
    expect(calls).toHaveLength(1);
    expect(calls[0]!.id).toBe('t1');
    expect(calls[0]!.version).toBe(1);
    expect(calls[0]!.sections).toMatchObject({ 'Implementation Plan': 'NEW plan body' });
  });

  it('edits a task field through the card and sends it to editTask', async () => {
    const calls: Array<{ fields: Record<string, unknown> }> = [];
    const client = makeClient({
      editTask: async (_id, fields) => {
        calls.push({ fields });
      },
    });
    const editText = (initial: string) => initial.replace('title: Login', 'title: Relogin');
    const { stdin } = render(
      <App client={client} projectId="p" projectName="Proj" editText={editText} />
    );
    await tick();
    stdin.write('l'); // expand feature
    await tick();
    stdin.write('j'); // select the task
    await tick();
    stdin.write('e'); // edit card
    await tick();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.fields).toMatchObject({ title: 'Relogin' });
  });

  it('edits a feature section body through the card and sends it to editFeature', async () => {
    const calls: Array<{
      id: string;
      fields: Record<string, unknown>;
      version: number;
      sections?: Record<string, string>;
    }> = [];
    let shown = '';
    const client = makeClient({
      editFeature: async (id, fields, version, sections) => {
        calls.push({ id, fields, version, sections });
      },
    });
    const editText = (initial: string) => {
      shown = initial;
      return initial.replace('auth body', 'NEW auth body');
    };
    const { stdin } = render(
      <App client={client} projectId="p" projectName="Proj" editText={editText} />
    );
    await tick();
    // selectedIndex 0 is the feature row by default.
    stdin.write('e'); // edit the feature card
    await tick();

    // the feature card uses `name` (not title) and carries the section body
    expect(shown).toContain('name: Auth');
    expect(shown).toContain('## Overview');
    expect(shown).toContain('auth body');
    // and the edited section reaches editFeature
    expect(calls).toHaveLength(1);
    expect(calls[0]!.id).toBe('f1');
    expect(calls[0]!.version).toBe(2);
    expect(calls[0]!.sections).toMatchObject({ Overview: 'NEW auth body' });
  });

  it('quick-moves the selected task through the client', async () => {
    const calls: Array<{ kind: string; id: string; target: string; version: number }> = [];
    const client = makeClient({
      move: async (kind, id, target, version) => {
        calls.push({ kind, id, target, version });
        return {};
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

  it('reverts the selected entity one pipeline state on b', async () => {
    const calls: Array<{ kind: string; id: string; version: number }> = [];
    const client = makeClient({
      revert: async (kind, id, version) => {
        calls.push({ kind, id, version });
      },
    });
    const { stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    stdin.write('l'); // expand feature
    await tick();
    stdin.write('j'); // select the task
    await tick();
    stdin.write('b'); // revert one step
    await tick();
    expect(calls).toEqual([{ kind: 'task', id: 't1', version: 1 }]);
  });

  it('starts in the project picker when no project is given', async () => {
    const client = makeClient({
      listProjects: async () => [
        { id: 'p', name: 'Proj' },
        { id: 'q', name: 'Other' },
      ],
    });
    const { lastFrame } = render(<App client={client} />);
    await tick();
    expect(lastFrame()).toContain('Select a project');
    expect(lastFrame()).toContain('Other');
    expect(lastFrame()).not.toContain('Auth'); // board not shown
  });

  it('opens the picker on p and lists projects', async () => {
    const client = makeClient({
      listProjects: async () => [
        { id: 'p', name: 'Proj' },
        { id: 'q', name: 'Other' },
      ],
    });
    const { lastFrame, stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    expect(lastFrame()).toContain('Auth'); // board first
    stdin.write('p');
    await tick();
    expect(lastFrame()).toContain('Select a project');
    expect(lastFrame()).toContain('Other');
  });

  it('selecting a project in the picker switches the board to it', async () => {
    const fetched: string[] = [];
    const otherBoard: BoardLike = {
      project: { id: 'q', name: 'Other' },
      features: [{ id: 'fz', name: 'Reports', status: 'NEW', priority: 'LOW', version: 1, tasks: [] }],
    };
    const client = makeClient({
      listProjects: async () => [
        { id: 'p', name: 'Proj' },
        { id: 'q', name: 'Other' },
      ],
      fetchBoard: async (id) => {
        fetched.push(id);
        return id === 'q' ? otherBoard : board;
      },
    });
    const { lastFrame, stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    stdin.write('p'); // open picker
    await tick();
    stdin.write('j'); // move to 'Other'
    await tick();
    stdin.write('\r'); // select
    await tick();
    expect(fetched).toContain('q');
    expect(lastFrame()).toContain('Reports');
  });

  it('quick-moves the selected feature through the client', async () => {
    const calls: Array<{ kind: string; id: string; target: string; version: number }> = [];
    const client = makeClient({
      move: async (kind, id, target, version) => {
        calls.push({ kind, id, target, version });
        return {};
      },
    });
    const { stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    // selectedIndex 0 is the feature row by default.
    stdin.write('a'); // quick-move → ACTIVE
    await tick();
    expect(calls).toEqual([{ kind: 'feature', id: 'f1', target: 'ACTIVE', version: 2 }]);
  });

  it('warns about stranded dependents after terminating with w', async () => {
    const client = makeClient({
      move: async () => ({
        newStatus: 'WILL_NOT_IMPLEMENT',
        affectedDependents: [{ id: 'd1', type: 'task' }],
      }),
    });
    const { lastFrame, stdin } = render(<App client={client} projectId="p" projectName="Proj" />);
    await tick();
    stdin.write('w'); // terminate the selected feature
    await tick();
    expect(lastFrame()).toContain('dependent');
  });
});
