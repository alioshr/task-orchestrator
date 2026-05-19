import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createSuccessResponse, createErrorResponse, uuidSchema, dependencyContainerTypeSchema } from './registry';
import { isTerminal, EXIT_STATE } from '../config';
import { advanceEntity } from '../services/lifecycle';

export function registerAdvanceTool(server: McpServer): void {
  server.tool(
    'advance',
    'Advance a task or feature one step forward in its pipeline. Refuses if blocked or already terminal. Auto-unblocks dependents when reaching CLOSED. Auto-advances parent feature when task starts or all tasks complete.',
    {
      containerType: dependencyContainerTypeSchema,
      id: uuidSchema,
      version: z.coerce.number().int().describe('Current version for optimistic locking'),
    },
    async (params) => {
      try {
        const result = advanceEntity({
          containerType: params.containerType,
          id: params.id,
          version: params.version,
        });

        if (!result.success) {
          const response = createErrorResponse(result.error, result.code);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }],
          };
        }

        const outcome = result.data;
        const mainMessage = `${params.containerType} advanced: ${outcome.oldStatus} → ${outcome.newStatus} (position: ${outcome.pipelinePosition ?? 'terminal'})`;
        const fullMessage = [mainMessage, ...outcome.messages].join(' ');

        // MCP-only presentation: graph hints when a task reaches a non-WNI
        // terminal status (kept out of the service per separation of concerns).
        let graphHints: { message: string; suggestedActions: string[] } | undefined;
        if (
          params.containerType === 'task' &&
          isTerminal('task', outcome.newStatus) &&
          outcome.newStatus !== EXIT_STATE
        ) {
          graphHints = {
            message: 'Task completed. Consider updating the knowledge graph.',
            suggestedActions: [
              'Update atom knowledge for areas affected by this task',
              'Update atom paths if files were moved or new directories created',
              'Append changelog entries for significant changes',
            ],
          };
        }

        const response = createSuccessResponse(fullMessage, {
          [params.containerType]: outcome.entity,
          transition: { from: outcome.oldStatus, to: outcome.newStatus },
          pipelinePosition: outcome.pipelinePosition,
          unblockedEntities: outcome.unblockedEntities,
          featureTransition: outcome.featureTransitionMsg,
          featureUnblockedEntities: outcome.featureUnblockedEntities,
          graphHints,
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }],
        };
      } catch (error: any) {
        const response = createErrorResponse(error.message || 'Internal error');
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }],
        };
      }
    }
  );
}
