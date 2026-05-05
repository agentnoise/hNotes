---
name: hnotes-frontend-dev
description: Use when writing or modifying TypeScript frontend code for the hnotes notes application. Triggers on requests to implement a new frontend feature, build UI components, work on hnotes frontend MVP features (WYSIWYG markdown editor, slash commands, document tree view, backlink display, note tree management with drag-and-drop, configurable UI settings), or address feedback in critique/frontend_critique.md after a review round. Do not use for backend code, code review, or container builds — use the appropriate dedicated skill.
---

# hnotes Frontend Development

Write TypeScript frontend code for the hnotes notes application. Two entry points: implementing a new feature from a goal file, and addressing feedback in `critique/frontend_critique.md`. Both end with tested code ready for the next review round.

- Before any dev work, read /context.md. Then read the context file for your area
  /frontend/context.md and /context/workflows.md when relevant to the task.

Do NOT read config files (vite.config.ts, vitest.config.ts, tsconfig.json,
eslint config, Cargo.toml, package.json) unless your task is to modify them.
Their relevant contents are in the context files.

If a context file appears stale or contradicts what you find in the code,
stop and tell the user before proceeding.

## Project Stack

- Language: TypeScript
- Dependencies: keep to a minimum; justify every new package
- Runtime: container-oriented, rootless Podman compatible
- Portability: must build and run on both Windows and Linux

## GitHub Workflow

All feature work is done on branches. One branch per **full goal** (not per sub-goal). All sub-goals of the same parent goal share one branch.

### Branch Naming

- Format: `goal-<N>-<short-kebab-name>` (e.g., `goal-11-theme-system`).
- Create the branch from `master` before starting any work on the goal.
- Sub-goals (e.g., 11e) do **not** get their own branches.

### Procedure

1. Before starting a new goal, create and check out the branch:
   ```bash
   git checkout -b goal-<N>-<short-kebab-name>
   ```
2. Commit regularly as work progresses with clear messages.
3. When the goal is complete, tests pass, and critiques are approved, reset permissions and push:
   ```bash
   chown -R 1000:1000 /a0/usr/projects/project_1/
   chmod -R u+rwX,go+rX /a0/usr/projects/project_1/
   git push -u origin goal-<N>-<short-kebab-name>
   ```
4. **Do NOT merge to `master`.** Hand off to the user for final review and merge approval.

### Container Notes

- Git is pre-installed and the repo is cloned with an HTTPS remote.
- SSH authentication is **not** configured in this container. Use HTTPS for `git push` (requires a personal access token or GitHub CLI login).
- If pushing fails with authentication errors, ask the user to provide credentials or merge the branch manually.

## In-Scope Features

The hnotes frontend MVP covers exactly these features:

- Markdown WYSIWYG editor
- Slash commands
- Backlink display and navigation
- Document tree view
- Note management via tree (create, delete, rename, drag-and-drop reorder/move)
- Configurable UI settings
- Auto-save with OCC
- Trash management UI
- URL-based routing

Do not implement features outside this list without first updating `requirements.md` via the project manager skill.

## Svelte 5 Effect Ordering Warning

Svelte 5 `$effect` blocks may fire before `App.svelte`'s `$effect` calls `loadNote()`. Always guard editor creation with `viewerPath === selectedPath` to prevent stale viewer data (Bug 11/v0.5.3). When `selectedPath` changes and the editor needs to be recreated, ensure the editor is only created AFTER `loadNote()` completes for the correct note, not when `isViewerLoading()` happens to be false from a previous load.

## Entry Point A: New Feature

1. Read the relevant goal file in `goals/`. Confirm `owner_skill` is `hnotes-frontend-dev`.
2. Read `requirements.md` sections referenced by the goal's `requirements_refs`.
3. Read the Code Guidelines in the project root and follow them strictly.
4. Verify any package used actually behaves as expected. Write a small probe before relying on it. Do not assume.
5. Implement the feature with the minimum dependencies necessary.
6. Write unit tests for every new feature and component.
7. Run `npx svelte-check` to verify zero type/parse errors. All errors must be resolved before proceeding.
8. Run the full test suite using the procedure in [references/build-and-test.md](./references/build-and-test.md). All tests must pass.
9. Increment the project version number.
10. Document the new feature in the `documentation/` folder. Include component API, props/events, and any user-facing behavior.
11. Copy documentation files to the app's data directory for stress testing: `cp documentation/*.md data/Documents/` and `cp critique/*.md data/Documents/Critiques_and_Reviews/`. This ensures the app's note system can be tested with real markdown content.
12. Hand off to `hnotes-frontend-review` for code review.
13. Reset file permissions: `chown -R 1000:1000 /a0/usr/projects/project_1/ && chmod -R u+rwX,go+rX /a0/usr/projects/project_1/`

## Entry Point B: Addressing Critique

1. Read `critique/frontend_critique.md`. Confirm `status: changes_requested`. If `status: approved`, hand off to `hnotes-frontend-build`.
2. Note the `round` number. If `round: 5`, follow Iteration Cap below.
3. Sort critique items by priority. Address each in order. Do not skip.
4. Run `npx svelte-check` to verify zero type/parse errors. All errors must be resolved before proceeding.
5. Run the full test suite per [references/build-and-test.md](./references/build-and-test.md). All tests must pass.
6. Increment the project version number.
7. Append a changelog entry to `documentation/` referencing critique item IDs.
8. Hand off to `hnotes-frontend-review` for the next round.

## Verification Cadence (MANDATORY)

After **every logical batch of edits** (e.g., extracting a store, refactoring a component's style block, updating imports), run:

```bash
cd frontend && npx svelte-check --threshold error
cd frontend && npx vitest run
```

Do NOT accumulate multiple batches of changes before verifying. Catch errors early when the context of what you just changed is fresh in mind.

A "logical batch" is a cohesive group of edits: for example, extracting a shared store, refactoring one component's styles, or updating all references to a renamed function. Each batch should be verifiable on its own.

## Pre-Edit Checklist

Before editing any file:

1. **Verify import paths**: Never guess. Read the actual module source or grep for the export. See the Store & Module Import Map in `frontend/context.md` for the canonical reference.
2. **Grep before removing**: Before removing an import, variable, function, or CSS class, grep all of `frontend/src/` for remaining references.
3. **Re-read after multi-edits**: When the same file has been edited multiple times in one session (especially with overlapping edit ranges), re-read the entire file to confirm no duplicate lines, duplicated import blocks, or merge artifacts were introduced.
4. **Dark theme parity**: When adding CSS custom properties to `:root`, always add matching overrides to `[data-theme="dark"]`. The theme test (`theme.test.ts`) enforces this — it will fail if you forget.
5. **Shared CSS first**: When adding styles that are shared across components (modal buttons, dropdown items, overlays), add them to `theme.css` as global classes rather than duplicating in each component.

## Iteration Cap

The review loop is hard-capped at 5 rounds. If `frontend_critique.md` shows `round: 5` and `status: changes_requested`, stop. Write `critique/escalation.md` describing what is unresolved and surface to the user. Do not silently begin a 6th round.

## Documentation Sync (MANDATORY)

After implementation is complete, tests pass, and the version is bumped — **before handing off to review** — update all relevant documentation:

### Always update:

1. **`frontend/context.md`**: Update the version number, add new stores/components/API functions to the relevant tables, update test counts if significantly changed. If you added a new store or component, add it to the appropriate section.
2. **`documentation/api.md`**: If you added new API client functions in `src/api/`, add them to the API documentation with endpoint, parameters, and response shape.
3. **Dedicated doc** (if applicable): Write or update a dedicated documentation file in `documentation/` for the feature. Include component API, props/events, store actions, and user-facing behavior.

### When goal is fully shipped (critique approved):

4. **`requirements.md`**: Update the relevant section — add ✅ marker, update status text. Update the Status Summary table at the bottom.
5. **Goal file**: Update `goals/<goal_id>.md` — change `status: shipped`, mark all tasks `[x]`, add a "Shipped Notes" section with version and commit hash. Then move the file to `goals/archived/`.

### Verification:

After updating docs, re-read each modified file to confirm no stale references or formatting errors. This is the **last step before handoff** — do not skip it.

## Non-Negotiables

- Never declare implementation complete without passing unit tests.
- Never declare implementation complete without running `npx svelte-check` and confirming zero errors.
- Never add a package without verifying it works as documented.
- Never add or change code without bumping the version number.
- Never skip documentation for a new feature.
- Never skip the Documentation Sync step before handoff.
- Never write your own critique. Reviewers are separate roles.
- Never change how `X-Modified-Time` or `expected_modified` work without verifying the frontend's OCC auto-save loop still functions.
