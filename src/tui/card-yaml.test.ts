import { describe, it, expect } from 'bun:test';
import {
  cardToYaml,
  parseCardYaml,
  blankFeatureYaml,
  blankTaskYaml,
  parseNewFeatureYaml,
} from './card-yaml';

// The TUI's signature feature: edit a card in $EDITOR (neovim) as YAML, then
// parse it back into a PATCH. These pin the round-trip and the parse guards.

describe('card-yaml round-trip', () => {
  it('round-trips the editable fields through serialize → parse', () => {
    const card = {
      id: 'abc',
      status: 'NEW',
      title: 'Task A',
      summary: 'first line',
      description: 'some detail',
      priority: 'HIGH',
      complexity: 3,
    };

    const edited = parseCardYaml(cardToYaml(card));
    expect(edited).toEqual({
      title: 'Task A',
      summary: 'first line',
      description: 'some detail',
      priority: 'HIGH',
      complexity: 3,
    });
  });

  it('serialize includes the editable fields and a read-only context comment', () => {
    const yaml = cardToYaml({
      id: 'xyz',
      status: 'ACTIVE',
      title: 'T',
      summary: 's',
      description: '',
      priority: 'LOW',
      complexity: 2,
    });
    expect(yaml).toContain('title: T');
    expect(yaml).toContain('priority: LOW');
    expect(yaml).toContain('# id: xyz');
    expect(yaml).toContain('status: ACTIVE');
  });

  it('parse ignores comments and unknown keys', () => {
    const edited = parseCardYaml('# a comment\ntitle: Hi\nbogus: 1\ncomplexity: 4\n');
    expect(edited).toEqual({ title: 'Hi', complexity: 4 });
  });

  it('parse keeps only present fields (partial edit)', () => {
    expect(parseCardYaml('priority: MEDIUM\n')).toEqual({ priority: 'MEDIUM' });
  });

  it('parse throws on malformed YAML', () => {
    expect(() => parseCardYaml('title: "unterminated\n')).toThrow();
  });

  it('parse throws when the document is not a mapping', () => {
    expect(() => parseCardYaml('- just\n- a\n- list\n')).toThrow();
  });
});

describe('blank-card templates (creation flow)', () => {
  it('blankFeatureYaml has name/priority/summary fields and a (new) header', () => {
    const yaml = blankFeatureYaml();
    expect(yaml).toContain('name:');
    expect(yaml).toContain('priority: MEDIUM');
    expect(yaml).toContain('summary:');
    expect(yaml).toContain('(new feature)');
  });

  it('blankTaskYaml has title/priority/complexity fields and a (new) header', () => {
    const yaml = blankTaskYaml();
    expect(yaml).toContain('title:');
    expect(yaml).toContain('priority: MEDIUM');
    expect(yaml).toContain('complexity: 1');
    expect(yaml).toContain('(new task)');
  });

  it('parseNewFeatureYaml extracts the feature fields (name, not title)', () => {
    const parsed = parseNewFeatureYaml(
      '# comment\nname: Payments\npriority: HIGH\nsummary: money\ndescription: stripe\n'
    );
    expect(parsed).toEqual({
      name: 'Payments',
      priority: 'HIGH',
      summary: 'money',
      description: 'stripe',
    });
  });

  it('parseNewFeatureYaml keeps only present fields', () => {
    expect(parseNewFeatureYaml('name: Just A Name\n')).toEqual({ name: 'Just A Name' });
  });

  it('a filled blank task template parses back via parseCardYaml', () => {
    const filled = blankTaskYaml().replace('title:', 'title: Refund flow');
    const parsed = parseCardYaml(filled);
    expect(parsed.title).toBe('Refund flow');
    expect(parsed.priority).toBe('MEDIUM');
    expect(parsed.complexity).toBe(1);
  });
});
