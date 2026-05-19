/**
 * Locks the get_next_task MCP tool response shape. No such test existed before
 * the P2.0 service extraction (recon correction #1) — this is the parity oracle
 * for the adapter rewrite.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { initConfig, resetConfig } from '../../config';
import { createProject } from '../../repos/projects';
import { createFeature } from '../../repos/features';
import { createTask } from '../../repos/tasks';
import { execute } from '../../repos/base';
import { Priority } from '../../domain/types';
import { registerGetNextTaskTool } from '../get-next-task';

let handler: (params: any) => Promise<any>;

function createMockServer(): McpServer {
  const handlers: Record<string, any> = {};
  return {
    tool: (name: string, _d: string, _p: any, h: any) => { handlers[name] = h; },
    _handlers: handlers,
  } as any;
}

function parseResponse(result: any): any {
  return JSON.parse(result.content[0].text);
}

beforeAll(() => {
  resetConfig();
  initConfig({
    version: '3.0',
    pipelines: { feature: ['NEW', 'ACTIVE', 'CLOSED'], task: ['NEW', 'ACTIVE', 'CLOSED'] },
  });
  const server = createMockServer();
  registerGetNextTaskTool(server);
  handler = (server as any)._handlers['get_next_task'];
});

beforeEach(() => {
  execute('DELETE FROM entity_tags', []);
  execute('DELETE FROM sections', []);
  execute('DELETE FROM tasks', []);
  execute('DELETE FROM features', []);
  execute('DELETE FROM projects', []);
});

describe('get_next_task tool', () => {
  it('returns the selected task row on success', async () => {
    const p = createProject({ name: 'P', summary: 's' });
    if (!p.success) throw new Error(p.error);
    const f = createFeature({ projectId: p.data.id, name: 'F', summary: 's', priority: Priority.HIGH });
    if (!f.success) throw new Error(f.error);
    const t = createTask({ featureId: f.data.id, title: 'T', summary: 's', priority: Priority.HIGH, complexity: 2 });
    if (!t.success) throw new Error(t.error);

    const res = parseResponse(await handler({ projectId: p.data.id }));
    expect(res.success).toBe(true);
    expect(res.message).toBe('Next task retrieved successfully');
    expect(res.data.id).toBe(t.data.id);
    expect(res.data.status).toBe('NEW');
  });

  it('returns the no-tasks message with null data when none match', async () => {
    const p = createProject({ name: 'Empty', summary: 's' });
    if (!p.success) throw new Error(p.error);
    const res = parseResponse(await handler({ projectId: p.data.id }));
    expect(res.success).toBe(true);
    expect(res.message).toBe('No available tasks found matching the criteria');
    expect(res.data).toBeNull();
  });
});
