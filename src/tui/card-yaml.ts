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

export interface CardSection {
  title: string;
  content: string;
}

// Below the `---` separator: editable section bodies as `## <title>` blocks.
// Headings map back to sections by title (content-only; renaming a heading does
// NOT rename the section — unknown titles are ignored by the backend).
function withSections(fields: string, sections?: CardSection[]): string {
  if (!sections || sections.length === 0) return fields;
  const body = sections.map((s) => `## ${s.title}\n\n${s.content}\n`).join('\n');
  return `${fields}---\n${body}`;
}

export function cardToYaml(card: CardEditableInput, sections?: CardSection[]): string {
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

  return withSections(header + stringify(editable), sections);
}

export interface FeatureCardInput {
  id?: string;
  status?: string;
  name: string;
  summary: string;
  description?: string | null;
  priority: string;
}

export function featureCardToYaml(card: FeatureCardInput, sections?: CardSection[]): string {
  const editable = {
    name: card.name,
    priority: card.priority,
    summary: card.summary ?? '',
    description: card.description ?? '',
  };

  const header =
    [
      '# Edit the fields below, then save and quit. Lines starting with # are ignored.',
      `# id: ${card.id ?? '(new)'}    status: ${card.status ?? '(n/a)'}  (read-only)`,
      '# priority: HIGH | MEDIUM | LOW',
      '',
    ].join('\n');

  return withSections(header + stringify(editable), sections);
}

// Blank "new card" templates for the creation flow ($EDITOR on an empty card).
// Hand-built (not stringify) so empty fields render as `name:` (parses to null)
// rather than `name: ""`, letting the user type straight after the colon.

export function blankFeatureYaml(): string {
  return [
    '# New feature (new feature) — fill in the fields, then save and quit.',
    '# Lines starting with # are ignored.   priority: HIGH | MEDIUM | LOW',
    '',
    'name:',
    'priority: MEDIUM',
    'summary:',
    'description:',
    '',
  ].join('\n');
}

export function blankTaskYaml(): string {
  return [
    '# New task (new task) — fill in the fields, then save and quit.',
    '# Lines starting with # are ignored.   priority: HIGH | MEDIUM | LOW   complexity: 1-10',
    '',
    'title:',
    'priority: MEDIUM',
    'complexity: 1',
    'summary:',
    'description:',
    '',
  ].join('\n');
}

export interface NewFeatureFields {
  name?: string;
  summary?: string;
  description?: string;
  priority?: string;
}

export function parseNewFeatureYaml(text: string): NewFeatureFields {
  const data = parse(text); // throws on malformed YAML
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('card must be a YAML mapping of fields');
  }

  const d = data as Record<string, unknown>;
  const out: NewFeatureFields = {};
  for (const field of ['name', 'summary', 'description', 'priority'] as const) {
    if (typeof d[field] === 'string') {
      out[field] = d[field] as string;
    }
  }
  return out;
}

export interface EditCard {
  fields: CardEdit;
  sections: Record<string, string>;
}

export interface FeatureEditCard {
  fields: NewFeatureFields;
  sections: Record<string, string>;
}

// Split a saved edit card into its field front-matter (above the first `---`
// line) and a title→content section map (`## <title>` blocks below it). With no
// separator the whole text is treated as front-matter and sections is empty.
function splitCard(text: string): { frontMatter: string; sections: Record<string, string> } {
  const lines = text.split('\n');
  const sep = lines.findIndex((l) => l.trim() === '---');
  const frontMatter = sep === -1 ? text : lines.slice(0, sep).join('\n');

  const sections: Record<string, string> = {};
  if (sep !== -1) {
    let title: string | null = null;
    let buffer: string[] = [];
    const flush = () => {
      if (title !== null) sections[title] = buffer.join('\n').trim();
    };
    for (const line of lines.slice(sep + 1)) {
      const heading = line.match(/^##\s+(.+?)\s*$/);
      if (heading) {
        flush();
        title = heading[1]!;
        buffer = [];
      } else if (title !== null) {
        buffer.push(line);
      }
    }
    flush();
  }

  return { frontMatter, sections };
}

// Parse a saved task edit card into a partial field edit plus a section map.
export function parseEditCard(text: string): EditCard {
  const { frontMatter, sections } = splitCard(text);
  return { fields: parseCardYaml(frontMatter), sections };
}

// Same, for a feature card (fields use `name`, not `title`, and no complexity).
export function parseFeatureEditCard(text: string): FeatureEditCard {
  const { frontMatter, sections } = splitCard(text);
  return { fields: parseNewFeatureYaml(frontMatter), sections };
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
