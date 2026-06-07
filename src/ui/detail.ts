// Human-client detail (TUI + GUI): GET /ui/{tasks,features}/:id → the entity plus
// its sections, ordered. Lazy-loaded when a card is opened (the board read stays
// lean and doesn't carry section bodies).

import { getTask } from '../repos/tasks';
import { getFeature } from '../repos/features';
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

export type FeatureDetailResponse =
  | { status: number; body: { success: true; data: { feature: unknown; sections: DetailSection[] } } }
  | { status: number; body: { success: false; code: string; error: string } };

function fail(status: number, code: string, error: string) {
  return { status, body: { success: false as const, code, error } };
}

function orderedSections(entityId: string, entityType: EntityType) {
  const sections = getSections(entityId, entityType);
  if (!sections.success) return null;
  return [...sections.data]
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((s) => ({
      title: s.title,
      usageDescription: s.usageDescription,
      content: s.content,
      ordinal: s.ordinal,
    }));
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

  const ordered = orderedSections(id.trim(), EntityType.TASK);
  if (ordered === null) {
    return fail(500, 'INTERNAL', 'failed to load sections');
  }

  return { status: 200, body: { success: true, data: { task: task.data, sections: ordered } } };
}

export function featureDetail(id: string): FeatureDetailResponse {
  if (!id?.trim()) {
    return fail(422, 'MISSING_FIELD', '`id` is required');
  }

  const feature = getFeature(id.trim());
  if (!feature.success) {
    return feature.code === 'NOT_FOUND'
      ? fail(404, 'NOT_FOUND', feature.error)
      : fail(500, feature.code ?? 'INTERNAL', feature.error);
  }

  const ordered = orderedSections(id.trim(), EntityType.FEATURE);
  if (ordered === null) {
    return fail(500, 'INTERNAL', 'failed to load sections');
  }

  return { status: 200, body: { success: true, data: { feature: feature.data, sections: ordered } } };
}
