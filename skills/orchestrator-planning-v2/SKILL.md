---
name: orchestrator-planning-v2
description: Use when the user describes new work (a feature/story with its tasks) to plan it into Task Orchestrator. Plans the whole story in ONE coarse HTTP call.
---

# Orchestrator Planning v2

Plan an entire story — the feature, all its tasks, their template sections, and
the BLOCKS dependencies between tasks — in **ONE** HTTP call.

**ALWAYS plan the whole story in this ONE macro call. NEVER create
features/tasks/sections individually.** There are no per-entity feature/task/
section endpoints; the macro is the only planning interface.

## Endpoint

```
POST <baseUrl>/agent/stories:plan
Content-Type: application/json
```

`<baseUrl>` is the running server's URL (e.g. `http://localhost:3000`).

## Getting a `projectId`

The macro needs a `projectId`. Reuse one you were given, resolve an existing
project by name, or create a new one:

```
GET  <baseUrl>/agent/projects/resolve?name=<exact name>
     -> 200 { success: true, data: { project: { id, name } } }              // unique match
     -> 200 { success: true, data: { project: null, reason: "NOT_FOUND" } } // no match
     -> 422 { success: false, code: "AMBIGUOUS_PROJECT", details: { candidates } }

POST <baseUrl>/agent/projects   { "name": "...", "summary": "...", "description"?: "..." }
     -> 201 { success: true, data: { project: { id, name } } }
     -> 422 { success: false, code: "MISSING_FIELD" }                       // name/summary missing or blank
```

## Request body

```json
{
  "projectId": "<uuid>",
  "templateIds": { "feature": "<uuid?>", "task": "<uuid?>" },
  "story": {
    "name": "...",
    "summary": "...",
    "priority": "HIGH|MEDIUM|LOW",
    "sections": { "Problem": "...", "Implementation Plan": "..." }
  },
  "tasks": [
    {
      "title": "...",
      "summary": "...",
      "priority": "HIGH|MEDIUM|LOW",
      "complexity": 1,
      "sections": { "Implementation Plan": "...", "Context Files": "...", "Verification": "..." }
    }
  ],
  "dependencies": [
    { "fromTaskIndex": 0, "toTaskIndex": 1, "type": "BLOCKS" }
  ]
}
```

- **Required:** `projectId`; `story.name`, `story.summary`, `story.priority`;
  each task's `title`, `summary`, `priority`, `complexity`.
- **`templateIds`** is optional — omit it to use the server's default
  templates (recommended).
- **`dependencies`** is optional. `{ fromTaskIndex: A, toTaskIndex: B, type: "BLOCKS" }`
  means task A blocks task B (indices into the `tasks` array). `type` must be
  `"BLOCKS"`.
- **`priority` MUST be exactly one of `HIGH`, `MEDIUM`, `LOW`.** Any other value
  is rejected with `422 MISSING_FIELD`; fix it and resend the macro call.

## Sections to fill (default templates)

Use exactly these section titles. Required sections must be non-blank.

**Story (feature):**

| Section | Required |
|---|---|
| Problem | yes |
| Implementation Plan | yes |
| Context Files | no |

**Task:**

| Section | Required |
|---|---|
| Implementation Plan | yes |
| Context Files | yes |
| Verification | yes |
| Dependencies and Constraints | no |
| Recommended Agent | no |

Section content is plain text only: no markdown headings, bullets, tables, or
code fences; real newlines, never `\n` literals. Be concrete — file paths,
commands, actionable steps.

## Reading the response

**200** → `{ "success": true, "data": { "feature", "tasks", "templateIdsUsed",
"sectionsLeftEmpty" } }`. **This 200 body IS the verification artifact.** It
confirms the feature, every task (in input order), the templates used, and
which optional sections were left empty. **Do NOT make any extra read call** —
this 200 body is the planning artifact. Planning is done.

**422** → `{ "success": false, "code", "error", "details" }`. Nothing was
persisted (validate-before-write). Fix the request from `details` and resend
the ONE corrected macro call:

- `code: "UNKNOWN_SECTION"` → you used a section title that does not exist.
  `details.allowedSectionTitles` lists the only valid titles for that
  `details.entity` — rebuild `sections` using exactly those.
- `code: "MISSING_REQUIRED_SECTION"` → `details.missingRequiredSections` lists
  required sections you left blank/missing — fill them.
- `code: "MISSING_FIELD"` → a required field is absent or the body shape is
  wrong; `error` says which.
- `code: "BAD_TEMPLATE"` → an explicit `templateIds` value is disabled or
  targets the wrong entity type; omit `templateIds` to use defaults.
- `code: "INVALID_DEPENDENCY"` → a `dependencies` entry is structurally wrong
  (index out of range, `from === to`, or `type !== "BLOCKS"`).

**500** → `{ "success": false, "error" }` — server fault, nothing persisted.

Self-correcting from a 422 (using `details`) and resending is still ONE more
macro call — never fall back to per-entity creation.
