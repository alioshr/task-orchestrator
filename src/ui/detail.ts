// Human-client task detail (TUI + GUI): GET /ui/tasks/:id → the task plus its
// sections, ordered. Lazy-loaded when a card is opened (the board read stays
// lean and doesn't carry section bodies).

import { getTask } from '../repos/tasks';
import { getSections } from '../repos/sections';
import { EntityType } from '../domain/types';

export interface DetailSection {
  title: string;
  usageDescription: string;
  content: string;
  ordinal: number;
}

export type DetailResponse =
  | { status: number; body: { success: true; data: { task: unknown; sections: DetailSection[] } } }
  | { status: number; body: { success: false; code: string; error: string } };

function fail(status: number, code: string, error: string): DetailResponse {
  return { status, body: { success: false, code, error } };
}

export function taskDetail(id: string): DetailResponse {
  if (!id?.trim()) {
    return fail(422, 'MISSING_FIELD', '`id` is required');
  }

  const task = getTask(id.trim());
  if (!task.success) {
    return task.code === 'NOT_FOUND'
      ? fail(404, 'NOT_FOUND', task.error)
      : fail(500, task.code ?? 'INTERNAL', task.error);
  }

  const sections = getSections(id.trim(), EntityType.TASK);
  if (!sections.success) {
    return fail(500, 'INTERNAL', sections.error);
  }

  const ordered = [...sections.data]
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((s) => ({
      title: s.title,
      usageDescription: s.usageDescription,
      content: s.content,
      ordinal: s.ordinal,
    }));

  return { status: 200, body: { success: true, data: { task: task.data, sections: ordered } } };
}
