import { describe, it, expect } from 'bun:test';
import {
  cardToYaml,
  parseCardYaml,
  parseEditCard,
  featureCardToYaml,
  parseFeatureEditCard,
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

describe('section-aware edit card', () => {
  const card = {
    id: 'abc',
    status: 'NEW',
    title: 'Invoice generation',
    summary: 'Monthly PDF invoices',
    description: '',
    priority: 'MEDIUM',
    complexity: 5,
  };

  it('cardToYaml appends section bodies below a --- separator', () => {
    const yaml = cardToYaml(card, [
      { title: 'Implementation Plan', content: 'Build the thing.' },
      { title: 'Context Files', content: 'src/foo.ts' },
    ]);

    expect(yaml).toContain('\n---\n');
    expect(yaml).toContain('## Implementation Plan');
    expect(yaml).toContain('Build the thing.');
    expect(yaml).toContain('## Context Files');
    // fields stay above the separator; sections below it
    expect(yaml.indexOf('title: Invoice generation')).toBeLessThan(yaml.indexOf('\n---\n'));
    expect(yaml.indexOf('\n---\n')).toBeLessThan(yaml.indexOf('## Implementation Plan'));
  });

  it('parseEditCard splits a saved card into fields and sections', () => {
    const text = [
      'title: Invoice generation',
      'priority: MEDIUM',
      'complexity: 5',
      'summary: Monthly PDF invoices',
      '---',
      '## Implementation Plan',
      '',
      'Build the thing.',
      'More detail.',
      '',
      '## Context Files',
      '',
      'src/foo.ts',
      '',
    ].join('\n');

    expect(parseEditCard(text)).toEqual({
      fields: {
        title: 'Invoice generation',
        priority: 'MEDIUM',
        complexity: 5,
        summary: 'Monthly PDF invoices',
      },
      sections: {
        'Implementation Plan': 'Build the thing.\nMore detail.',
        'Context Files': 'src/foo.ts',
      },
    });
  });

  it('round-trips fields + sections through cardToYaml → parseEditCard', () => {
    const sections = [
      { title: 'Implementation Plan', content: 'Step one.\n\nStep two.' },
      { title: 'Context Files', content: 'src/foo.ts' },
    ];
    const parsed = parseEditCard(cardToYaml(card, sections));

    expect(parsed.fields).toEqual({
      title: 'Invoice generation',
      priority: 'MEDIUM',
      complexity: 5,
      summary: 'Monthly PDF invoices',
      description: '',
    });
    // internal blank lines within a section body survive the round-trip
    expect(parsed.sections).toEqual({
      'Implementation Plan': 'Step one.\n\nStep two.',
      'Context Files': 'src/foo.ts',
    });
  });

  it('parseEditCard returns empty sections when there is no --- separator', () => {
    expect(parseEditCard('title: Just fields\npriority: LOW\n')).toEqual({
      fields: { title: 'Just fields', priority: 'LOW' },
      sections: {},
    });
  });
});

describe('feature edit card', () => {
  const feature = {
    id: 'f1',
    status: 'ACTIVE',
    name: 'User Authentication',
    summary: 'Login & signup',
    description: '',
    priority: 'HIGH',
  };

  it('featureCardToYaml uses name (not title), has no complexity, and appends sections', () => {
    const yaml = featureCardToYaml(feature, [{ title: 'Overview', content: 'the feature' }]);
    expect(yaml).toContain('name: User Authentication');
    expect(yaml).not.toContain('title:');
    expect(yaml).not.toContain('complexity');
    expect(yaml).toContain('\n---\n');
    expect(yaml).toContain('## Overview');
    expect(yaml).toContain('the feature');
  });

  it('round-trips feature fields + sections via parseFeatureEditCard', () => {
    const parsed = parseFeatureEditCard(
      featureCardToYaml(feature, [
        { title: 'Overview', content: 'the feature' },
        { title: 'Notes', content: 'line one\nline two' },
      ])
    );
    expect(parsed.fields).toEqual({
      name: 'User Authentication',
      summary: 'Login & signup',
      description: '',
      priority: 'HIGH',
    });
    expect(parsed.sections).toEqual({
      Overview: 'the feature',
      Notes: 'line one\nline two',
    });
  });
});
