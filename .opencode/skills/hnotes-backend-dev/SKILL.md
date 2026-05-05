---
name: hnotes-backend-dev
description: Use when writing or modifying Rust backend code for the hnotes notes application. Triggers on requests to implement a new backend feature, build or change CRUD endpoints, work on hnotes MVP features (logging, notes CRUD, trashcan recovery, configurable settings, document tree management, frontend API endpoints), or address feedback in critique/backend_critique.md after a review round. Do not use for reviewing code or writing critiques — use hnotes-backend-review. Do not use for building or deploying the container — use hnotes-backend-build.
---

# hnotes Backend Development

Write Rust backend code for the hnotes notes application. This skill has two entry points: implementing a brand-new feature, and addressing reviewer feedback from `critique/backend_critique.md`. Both end the same way: tested code that is ready for the next review round.

Before any dev work, read /context.md. Then read the context file for your area
/backend/context.md and /context/workflows.md when relevant to the task.

Do NOT read config files (vite.config.ts, vitest.config.ts, tsconfig.json,
eslint config, Cargo.toml, package.json) unless your task is to modify them.
Their relevant contents are in the context files.

If a context file appears stale or contradicts what you find in the code,
stop and tell the user before proceeding.

## Project Stack

- Language: Rust
- Dependencies: keep to a minimum; justify every new crate
- Runtime: container-oriented, rootless Podman compatible

## GitHub Workflow

All feature work is done on branches. One branch per **full goal** (not per sub-goal). All sub-goals of the same parent goal share one branch.

### Branch Naming

- Format: `goal-<N>-<short-kebab-name>` (e.g., `goal-11-theme-system`).
- Create the branch from `master` before starting any work on the goal.
- Sub-goals (e.g., 11d) do **not** get their own branches.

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

The hnotes MVP covers exactly these features:

- Logging system
- CRUD operations for notes
- Trashcan for deleted file recovery
- Configurable settings
- Document tree management
- API endpoints for the frontend
- Optimistic concurrency control (OCC) for concurrent writes
- Streaming note retrieval with metadata headers
- TOCTOU-hardened trash operations

Do not implement features outside this list without first updating `requirements.md`.

## Auto-Save/OCC Interaction Warning

Any backend change to `write_note`, `open_note`, or the `X-Modified-Time` header must be verified against the frontend's auto-save OCC loop. The frontend captures `X-Modified-Time` from GET responses and sends it as `expected_modified` on PUT. Changing how mtime is computed, compared, or returned will break the frontend.

## Entry Point A: New Feature

1. Read `requirements.md` and confirm the feature scope.
2. Read the Code Guidelines at /a0/usr/projects/project_1/.a0proj/instructions/Code Guidelines.md and follow them strictly.
3. Verify any library used actually behaves as expected. Write a small probe or test before committing to it. Do not assume.
4. Implement the feature with the minimum dependencies necessary.
5. Write unit tests for every new feature.
6. Run the full test suite using the procedure in [references/build-and-test.md](./references/build-and-test.md). All tests must pass.
7. Increment the project version number.
8. Document the new endpoint or feature in the `documentation/` folder. Include request/response shape, status codes, and error cases.
9. Copy documentation files to the app's data directory for stress testing: `cp documentation/*.md data/Documents/` and `cp critique/*.md data/Documents/Critiques_and_Reviews/`. This ensures the app's note system can be tested with real markdown content.
10. Hand off to hnotes-backend-review.
11. Reset file permissions: `chown -R 1000:1000 /a0/usr/projects/project_1/ && chmod -R u+rwX,go+rX /a0/usr/projects/project_1/`

## Entry Point B: Addressing Critique

1. Read `critique/backend_critique.md`. Confirm `status: changes_requested`. If `status: approved`, exit this skill and hand off to hnotes-backend-build instead.
2. Note the `round` number. If `round: 5`, do not silently continue — see Iteration Cap below.
3. Sort critique items by priority as listed in the file.
4. Address each item in priority order. Do not skip items, do not cherry-pick.
5. Run the full test suite using the procedure in [references/build-and-test.md](./references/build-and-test.md). All tests must pass.
6. Increment the project version number.
7. Append a changelog entry to the relevant file in `documentation/` describing which critique items were addressed and how. Reference critique items by their identifier from the critique file.
8. Hand off to hnotes-backend-review for the next round.

## Verification Cadence (MANDATORY)

After **every logical batch of edits** (e.g., extracting a helper, refactoring a module, adding a new test), run:

```bash
cargo test --all
cargo clippy -- -D warnings
```

Do NOT accumulate multiple batches of changes before verifying. Catch errors early when the context of what you just changed is fresh in mind.

A "logical batch" is a cohesive group of edits: for example, extracting a helper from one module into another, or adding a new API endpoint with its handler, storage function, and test.

## Pre-Edit Checklist

Before editing any Rust source file:

1. **Check existing helpers first**: Before creating a new utility function, check `api/helpers.rs`, `storage/helpers.rs`, and `storage/path_util.rs` for an existing one. Common patterns like `blocking()`, `resolve_effective_root()`, `atomic_write_json()`, `rename_exclusive()` already exist.
2. **Respect layer boundaries**: API handlers should not construct file paths or resolve roots directly. Use `StorageEngine::resolve_root()` or the helpers in `api/helpers.rs`. If you find yourself calling `fs::canonicalize` or constructing `PathBuf` in an API handler, move it to the storage layer.
3. **Use atomic operations**: When writing persistent data, use `atomic_write_json()` (write to temp, then rename). Never use check-then-act patterns for filesystem operations without atomic guarantees.
4. **Sanitize error messages**: Use `AppError::user(err, message)` for 4xx (safe client-facing message) and `AppError::new(err)` for 5xx (generic message, no internal leak). Never expose filesystem paths or internal details to the client.

## Iteration Cap

The review loop is hard-capped at 5 rounds. If `critique/backend_critique.md` shows `round: 5` and still has `status: changes_requested`, stop. Do not begin a 6th round of fixes. Instead:

1. Write a summary in `critique/escalation.md` describing what critique items remain unresolved, what was attempted, and why convergence failed.
2. Surface the situation to the user explicitly. Do not silently keep iterating.

## Documentation Sync (MANDATORY)

After implementation is complete, tests pass, and the version is bumped — **before handing off to review** — update all relevant documentation:

### Always update:

1. **`backend/context.md`**: Add any new API routes to the API Surface table, add new modules to the Module Layout table, update version if stale. If you added a new module or changed `AppState`, update those sections.
2. **`documentation/api.md`**: Add new endpoints with method, path, description, request/response shape, and status codes. If the endpoint is fully documented in a dedicated file (e.g., `documentation/search_api.md`), add a summary entry with a cross-reference link instead.
3. **Dedicated doc** (if applicable): Write or update a dedicated documentation file in `documentation/` for the feature (e.g., `documentation/search_api.md`). Include request/response shape, status codes, error cases, and usage notes.

### When goal is fully shipped (critique approved):

4. **`requirements.md`**: Update the relevant section — add ✅ marker, update status text. Update the Status Summary table at the bottom.
5. **Goal file**: Update `goals/<goal_id>.md` — change `status: shipped`, mark all tasks `[x]`, add a "Shipped Notes" section with version and commit hash. Then move the file to `goals/archived/`.

### Verification:

After updating docs, re-read each modified file to confirm no stale references or formatting errors. This is the **last step before handoff** — do not skip it.

## Non-Negotiables

- Never declare implementation complete without passing unit tests.
- Never add a dependency without verifying it works as documented.
- Never add or change code without bumping the version number.
- Never skip documentation for a new endpoint or for a critique fix.
- Never skip the Documentation Sync step before handoff.
- Never write your own critique. The reviewer is a separate role.
