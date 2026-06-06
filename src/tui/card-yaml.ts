// Card ↔ YAML for the TUI's $EDITOR flow: serialize a task's editable fields to
// a YAML blob (with read-only context as comments), let the user edit it in
// neovim, then parse it back into a partial edit for PATCH /ui/tasks/:id.
//
// Reuses the `yaml` dependency already in the project. Comments and unknown keys
// are dropped on parse; only the known editable fields survive.

import { parse, stringify } from 'yaml';

export interface CardEditableInput {
  id?: string;
  status?: string;
  title: string;
  summary: string;
  description?: string | null;
  priority: string;
  complexity: number;
}

export interface CardEdit {
  title?: string;
  summary?: string;
  description?: string;
  priority?: string;
  complexity?: number;
}

export function cardToYaml(card: CardEditableInput): string {
  const editable = {
    title: card.title,
    priority: card.priority,
    complexity: card.complexity,
    summary: card.summary ?? '',
    description: card.description ?? '',
  };

  const header =
    [
      '# Edit the fields below, then save and quit. Lines starting with # are ignored.',
      `# id: ${card.id ?? '(new)'}    status: ${card.status ?? '(n/a)'}  (read-only)`,
      '# priority: HIGH | MEDIUM | LOW      complexity: 1-10',
      '',
    ].join('\n');

  return header + stringify(editable);
}

export function parseCardYaml(text: string): CardEdit {
  const data = parse(text); // throws on malformed YAML
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('card must be a YAML mapping of fields');
  }

  const d = data as Record<string, unknown>;
  const out: CardEdit = {};

  for (const field of ['title', 'summary', 'description', 'priority'] as const) {
    if (typeof d[field] === 'string') {
      out[field] = d[field] as string;
    }
  }
  if (typeof d.complexity === 'number') {
    out.complexity = d.complexity;
  }

  return out;
}
