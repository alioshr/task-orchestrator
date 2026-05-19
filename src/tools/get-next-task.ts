import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createSuccessResponse, createErrorResponse, optionalUuidSchema } from './registry';
import { getNextTask } from '../services/selection';

export function registerGetNextTaskTool(server: McpServer): void {
  server.tool(
    'get_next_task',
    'Get the next recommended task to work on. Returns the highest priority NEW task that is not blocked. Ordered by priority (HIGH > MEDIUM > LOW), complexity (simpler first), then oldest created_at.',
    {
      projectId: optionalUuidSchema.describe('Filter by project ID'),
      featureId: optionalUuidSchema.describe('Filter by feature ID'),
      priority: z.string().optional().describe('Filter by priority (HIGH, MEDIUM, LOW)'),
    },
    async (params: any) => {
      const result = getNextTask({
        projectId: params.projectId,
        featureId: params.featureId,
        priority: params.priority,
      });

      if (!result.success) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify(createErrorResponse('Failed to get next task', result.error), null, 2),
          }],
        };
      }

      if (result.data === null) {
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify(createSuccessResponse('No available tasks found matching the criteria', null), null, 2),
          }],
        };
      }

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(createSuccessResponse('Next task retrieved successfully', result.data), null, 2),
        }],
      };
    }
  );
}
