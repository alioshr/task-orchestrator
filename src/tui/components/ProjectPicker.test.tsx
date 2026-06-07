import { describe, it, expect } from 'bun:test';
import React from 'react';
import { render } from 'ink-testing-library';
import { ProjectPicker } from './ProjectPicker';

const projects = [
  { id: 'p1', name: 'Orchestrator' },
  { id: 'p2', name: 'Ship Board' },
];

describe('ProjectPicker', () => {
  it('lists the projects and marks the selected one', () => {
    const { lastFrame } = render(<ProjectPicker projects={projects} selectedIndex={1} />);
    const frame = lastFrame()!;
    expect(frame).toContain('Orchestrator');
    expect(frame).toContain('Ship Board');
    // The selected row carries the pointer.
    const lines = frame.split('\n');
    const selectedLine = lines.find((l) => l.includes('Ship Board'))!;
    expect(selectedLine).toContain('❯');
  });

  it('shows an empty hint when there are no projects', () => {
    const { lastFrame } = render(<ProjectPicker projects={[]} selectedIndex={0} />);
    expect(lastFrame()).toContain('No projects');
  });
});
