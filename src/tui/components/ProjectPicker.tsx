import React from 'react';
import { Box, Text } from 'ink';
import type { ProjectRef } from '../client';

// Presentational project picker (navigation lives in App, like BoardView).
export interface ProjectPickerProps {
  projects: ProjectRef[];
  selectedIndex: number;
}

export function ProjectPicker({ projects, selectedIndex }: ProjectPickerProps) {
  return (
    <Box flexDirection="column">
      <Text bold color="cyan">
        ▌ Select a project
      </Text>
      {projects.length === 0 ? (
        <Text dimColor> No projects yet — create one with `orchestrator project create`.</Text>
      ) : (
        projects.map((p, i) => (
          <Text key={p.id} inverse={i === selectedIndex}>
            {i === selectedIndex ? '❯ ' : '  '}
            {p.name}
          </Text>
        ))
      )}
    </Box>
  );
}
