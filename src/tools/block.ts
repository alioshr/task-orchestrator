import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createSuccessResponse, createErrorResponse, uuidSchema, dependencyContainerTypeSchema } from './registry';
import { blockEntity } from '../services/lifecycle';

export function registerBlockTool(server: McpServer): void {
  server.tool(
    'block',
    'Block a task or feature. blockedBy accepts an array of UUID strings (existing task/feature IDs that are not terminal) or the string "NO_OP" (requires blockedReason). Idempotent: existing blockers are preserved, new ones merged.',
    {
      containerType: dependencyContainerTypeSchema,
      id: uuidSchema,
      version: z.coerce.number().int().describe('Current version for optimistic locking'),
      blockedBy: z.union([
        z.array(z.string()),
        z.string().transform((s, ctx) => {
          if (s === 'NO_OP') return s;
          try {
            const parsed = JSON.parse(s);
            if (Array.isArray(parsed) && parsed.every(i => typeof i === 'string')) return parsed;
          } catch {}
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Expected array of UUID strings or "NO_OP"' });
          return z.NEVER;
        }),
      ]).describe('Array of UUID strings or "NO_OP"'),
      blockedReason: z.string().optional().describe('Required when blockedBy is NO_OP. Optional context for UUID blockers.'),
    },
    async (params) => {
      try {
        const result = blockEntity({
          containerType: params.containerType,
          id: params.id,
          version: params.version,
          blockedBy: params.blockedBy as string[] | 'NO_OP',
          blockedReason: params.blockedReason,
        });

        if (!result.success) {
          const response = createErrorResponse(result.error, result.code);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }],
          };
        }

        const addedCount = result.data.addedBlockers.length;
        const message = addedCount > 0
          ? `${params.containerType} blocked: added ${addedCount} blocker(s). Total blockers: ${result.data.totalBlockers.length}.`
          : `${params.containerType} already blocked by all specified entities (no changes).`;

        const response = createSuccessResponse(message, {
          [params.containerType]: result.data.entity,
          addedBlockers: result.data.addedBlockers,
          totalBlockers: result.data.totalBlockers,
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
