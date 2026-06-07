---
name: orchestrator-planning-v2
description: Use when the user describes new work to plan into Task Orchestrator. Use the orchestrator CLI only, create or resolve the project, and plan the full story in one macro command.
---

# Orchestrator Planning v2

Plan one coherent story into Task Orchestrator through the CLI. The CLI is the
agent interface; do not call HTTP, MCP tools, or the database directly.

## Command Surface

Use `orchestrator`. If unavailable in this source checkout, use `bun run cli`
with the same arguments.

Run this once per session; it is idempotent:

```bash
orchestrator start
```

CLI stdout is machine-readable JSON. Human status lines go to stderr.

## Project

If the user gives a `projectId`, use it directly. Otherwise resolve an exact,
case-sensitive project name first. If the user did not name a project, use the
current repo or workspace name.

```bash
orchestrator project resolve --name "<project name>" --pretty
```

If stdout has `{ "project": null, "reason": "NOT_FOUND" }`, create it:

```bash
orchestrator project create --name "<project name>" --summary "<short summary>" --pretty
```

If the resolve command fails with `AMBIGUOUS_PROJECT`, stop and ask the user
which project to use. Do not guess.

## Story Macro

Always plan the whole story in one `story plan` command. Never create features,
tasks, templates, sections, or dependencies individually.

Prefer stdin so no draft JSON is left in the repo:

```bash
orchestrator story plan --pretty <<'JSON'
{
  "projectId": "<project-id>",
  "story": {
    "name": "...",
    "summary": "...",
    "priority": "HIGH",
    "sections": {
      "Problem": "...",
      "Implementation Plan": "...",
      "Context Files": "..."
    }
  },
  "tasks": [
    {
      "title": "...",
      "summary": "...",
      "priority": "HIGH",
      "complexity": 3,
      "sections": {
        "Implementation Plan": "...",
        "Context Files": "...",
        "Verification": "...",
        "Dependencies and Constraints": "...",
        "Recommended Agent": "codex"
      }
    }
  ],
  "dependencies": [
    { "fromTaskIndex": 0, "toTaskIndex": 1, "type": "BLOCKS" }
  ]
}
JSON
```

`templateIds` is optional; omit it unless the user explicitly requires a
specific template. The server applies default templates.

## Required Sections

Use these exact section titles.

Story sections:

- `Problem` required
- `Implementation Plan` required
- `Context Files` optional

Task sections:

- `Implementation Plan` required
- `Context Files` required
- `Verification` required
- `Dependencies and Constraints` optional
- `Recommended Agent` optional

Section content should be plain text: concrete file paths, commands, decisions,
and constraints. Avoid markdown headings, tables, and code fences inside section
bodies.

## Planning Quality

Before planning, inspect the repo enough to produce executable tasks. Do not
invent file paths when a quick search can verify them.

Make tasks independently executable where possible. Add a `BLOCKS` dependency
only when task B cannot reasonably start before task A is complete; do not chain
tasks just for ordering preference.

Use complexity `1` to `10`. Prefer:

- `1-2`: tiny, localized work
- `3-5`: normal implementation or focused test work
- `6-8`: cross-module or uncertain work
- `9-10`: broad, risky, or research-heavy work

Use `Recommended Agent` sparingly:

- `codex` for repo-local implementation, tests, and refactors
- `opus` for ambiguous design, deep review, or high-context reasoning
- `sonnet` for straightforward implementation or test-writing

## Response Handling

On success, the command stdout is the planning artifact. It contains the
created feature, tasks, templates used, and optional sections left empty. Do not
make extra verification reads.

On validation failure, fix the JSON and resend one corrected macro call:

- `UNKNOWN_SECTION`: use only the allowed section titles in `details`
- `MISSING_REQUIRED_SECTION`: fill every listed required section
- `MISSING_FIELD`: add or correct the named field
- `BAD_TEMPLATE`: omit `templateIds` unless the user provided the template
- `INVALID_DEPENDENCY`: fix task indices, self-dependencies, or type

On 5xx/internal errors, stop and report the server fault.
