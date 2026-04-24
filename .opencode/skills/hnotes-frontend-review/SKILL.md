---
name: hnotes-frontend-review
description: Use when reviewing TypeScript frontend code for the hnotes notes application and producing a code critique. Triggers on requests to review hnotes frontend code, run a code review pass on the frontend, write a frontend critique, or evaluate a frontend implementation. This skill writes critique/frontend_critique.md. Do not use for backend code review (use hnotes-backend-review), implementing fixes (use hnotes-frontend-dev), or building (use hnotes-frontend-build).
---

# hnotes Frontend Code Review

Review TypeScript frontend code for hnotes and write a critique to `critique/frontend_critique.md`. This skill is the **author of frontend code critiques**, never the fixer of them. Visual and UX concerns are out of scope here — those are handled manually by the user.

- Before any work, read /context.md. Then read the context file for your area 
/frontend/context.md and /context/workflows.md when relevant to the task.

Do NOT read config files (vite.config.ts, vitest.config.ts, tsconfig.json, 
eslint config, Cargo.toml, package.json) unless your task is to modify them. 
Their relevant contents are in the context files.

If a context file appears stale or contradicts what you find in the code, 
stop and tell the user before proceeding.


## Role Boundary

Reads code, writes critiques. Does not modify source, run rebuilds, or evaluate visual design. If the issue is "this button is ugly," that's the UX reviewer's job. If the issue is "this component re-renders the entire tree on every keystroke," that's this skill's job.

## Entry Conditions


Only run a review when:

- Implementation or critique-fix round is complete.
- All unit tests pass (verify per [references/build-and-test.md](./references/build-and-test.md)).
- **`npx svelte-check` passes with zero errors** (type errors, unused imports, and Svelte parse errors all block approval).
- Version number has been bumped since the last review.
- New or changed components have documentation in `documentation/`.

If any condition fails, surface the gap and return to `hnotes-frontend-dev`.

## Review Procedure

1. Determine the round number from the existing `critique/frontend_critique.md`. If approved was already written, do not re-review — hand off to build. If no file exists, this is round 1.
2. If the new round number would be 6, write `critique/escalation.md` and stop.
3. Read all source changes since the last review against:
   - `requirements.md` and the relevant goal file in `goals/` — does the code implement what was specified?
   - The Code Guidelines in the project root.
   - The previous critique (if any) — were prior items actually addressed?
4. Evaluate for: correctness, test coverage, error handling, dependency justification, cross-platform safety, type safety (no gratuitous `any`), component re-render efficiency, accessibility *at the code level* (semantic HTML, ARIA attributes, keyboard handlers wired up), state management hygiene, and adherence to minimum-dependencies philosophy.
   - **Svelte 5 effect ordering**: Check for stale viewer data in `$effect` blocks — guard editor creation with `viewerPath === selectedPath` (Bug 11/v0.5.3).
   - **OCC timestamp propagation**: Verify `startEditing()` receives the correct `modifiedTime` from `getViewerModified()`, not a stale value from a previous note.
5. Write the critique using the format below. Overwrite `critique/frontend_critique.md` — do not append.

## Critique File Format

```
---
round: <integer, 1-5>
status: <changes_requested | approved>
reviewed_version: <project version that was reviewed>
---

# Frontend Code Critique — Round <N>

## Summary
<one paragraph: overall state of the code, what changed since last round>

## Items
### [P1-001] <short title>
**Priority:** P1 (blocker) | P2 (should fix) | P3 (nice to have)
**Location:** <file:line or component>
**Issue:** <what is wrong>
**Suggested fix:** <what the dev should do>

### [P1-002] ...
```

Item identifiers persist across rounds — if `[P1-001]` was not fixed and reappears in round 2, keep the same ID.

## Approval Criteria

Mark `status: approved` only when:

- No P1 items remain.
- No P2 items remain, OR remaining P2s have been explicitly accepted by the user as deferred.
- All items from previous rounds have been verifiably addressed in code, not just claimed in changelogs.
- Tests pass and cover the changed code.
- Documentation matches the implementation.

## Non-Negotiables

- Never edit source code.
- Never approve while P1 items remain.
- Never approve without re-running the test suite.
- Never approve without running `npx svelte-check` and confirming zero errors.
- Never review visual or UX concerns — those are handled manually by the user.
- Never run a 6th round. Escalate instead.
