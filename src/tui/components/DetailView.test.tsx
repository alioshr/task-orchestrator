import { describe, it, expect } from 'bun:test';
import React from 'react';
import { render } from 'ink-testing-library';
import { DetailView } from './DetailView';
import type { TaskDetail } from '../client';

const detail: TaskDetail = {
  task: {
    id: 't1',
    title: 'Build login',
    status: 'ACTIVE',
    priority: 'HIGH',
    summary: 'the login screen',
    complexity: 3,
    version: 2,
    blockedBy: [],
  },
  sections: [
    { title: 'Implementation Plan', usageDescription: 'how', content: 'do the thing', ordinal: 0 },
    { title: 'Verification', usageDescription: 'check', content: 'assert it works', ordinal: 1 },
  ],
};

describe('DetailView', () => {
  it('renders the task header, summary, and section titles + content', () => {
    const { lastFrame } = render(<DetailView detail={detail} />);
    const frame = lastFrame()!;
    expect(frame).toContain('Build login');
    expect(frame).toContain('ACTIVE');
    expect(frame).toContain('the login screen');
    expect(frame).toContain('Implementation Plan');
    expect(frame).toContain('do the thing');
    expect(frame).toContain('Verification');
  });

  it('shows a loading line when detail is null', () => {
    const { lastFrame } = render(<DetailView detail={null} />);
    expect(lastFrame()).toContain('Loading');
  });
});
