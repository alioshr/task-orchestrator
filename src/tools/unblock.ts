import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createSuccessResponse, createErrorResponse, uuidSchema, dependencyContainerTypeSchema } from './registry';
import { unblockEntity } from '../services/lifecycle';

export function registerUnblockTool(server: McpServer): void {
  server.tool(
    'unblock',
    'Remove specific blockers from a task or feature. Pass blockedBy as an array of UUIDs to remove, or "NO_OP" to remove the NO_OP blocker. Idempotent: succeeds even if blocker is already absent. Clears blockedReason when NO_OP is no longer present.',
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
      ]).describe('Array of UUID strings to remove, or "NO_OP" to remove the NO_OP blocker'),
    },
    async (params) => {
      try {
        const result = unblockEntity({
          containerType: params.containerType,
          id: params.id,
          version: params.version,
          blockedBy: params.blockedBy as string[] | 'NO_OP',
        });

        if (!result.success) {
          const response = createErrorResponse(result.error, result.code);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }],
          };
        }

        const { removedBlockers, remainingBlockers, isFullyUnblocked, entity } = result.data;
        const message = isFullyUnblocked
          ? `${params.containerType} fully unblocked. No remaining blockers.`
          : removedBlockers.length > 0
            ? `${params.containerType} partially unblocked: removed ${removedBlockers.length} blocker(s). ${remainingBlockers.length} remaining.`
            : `No matching blockers found to remove (idempotent success).`;

        const response = createSuccessResponse(message, {
          [params.containerType]: entity,
          removedBlockers,
          remainingBlockers,
          isFullyUnblocked,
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
