---
name: hnotes-backend-build
description: Use when building, rebuilding, or deploying the hnotes Rust backend container after the review loop has produced an approved critique. Triggers on requests to build the hnotes backend, rebuild the container, deploy hnotes, redeploy after approval, or release the hnotes backend. Verifies critique/backend_critique.md shows status approved before running. Do not use for writing or modifying code — use hnotes-backend-dev. Do not use for code review — use hnotes-backend-review.
---

# hnotes Backend Build and Deploy

Force-rebuild and redeploy the hnotes Rust backend container. This skill is the **only** path that touches the running container, and it runs only after the review loop has signed off.

## Hard Precondition

Before running anything, read `critique/backend_critique.md` and confirm:

- File exists.
- Frontmatter shows `status: approved`.
- The `reviewed_version` in the critique matches the current project version (no code has changed since approval).

If any of those checks fails, **do not build**. Surface the failure and return control to the appropriate skill:

- Missing or `status: changes_requested` → hnotes-backend-dev (to address critique).
- Version mismatch → hnotes-backend-review (re-review the newer code).
- File missing entirely → hnotes-backend-review (run round 1).

## Local Development Fast Path

Container deployment is **deprioritized**. For local development, this skill's only responsibility is verifying tests pass:

```bash
cargo test --all
```

If tests pass and the user is running locally (not in a container), the build is complete. Skip container steps.
 
- Before any dev work, read /context.md. Then read the context file for your area 
/backend/context.md and /context/workflows.md when relevant to the task.

Do NOT read config files (vite.config.ts, vitest.config.ts, tsconfig.json, 
eslint config, Cargo.toml, package.json) unless your task is to modify them. 
Their relevant contents are in the context files.

If a context file appears stale or contradicts what you find in the code, 
stop and tell the user before proceeding.

## Build and Deploy Procedure

Follow [references/build-and-test.md](./references/build-and-test.md) for the exact commands. The high-level sequence:

1. Run the full test suite one final time. All tests must pass. A test failure here aborts the build.
2. Force a full container rebuild with no cache and a fresh base image pull.
3. Stop the existing container.
4. Remove the existing container. Do not rely on `podman restart`.
5. Redeploy the freshly built image with the configured name, port, and restart policy.
6. Run the post-deploy verification checks (process running, logs clean, health endpoint responding).

## On Verification Failure

If post-deploy verification fails:

1. Roll back to the previously known-good image tag.
2. Write a new round of critique by handing off to hnotes-backend-review with the failure recorded as a P1 item describing what went wrong at deploy time.
3. Do not retry the build until a fresh approval is produced.

## Non-Negotiables

- Never build without `status: approved` in the current critique.
- Never build if `reviewed_version` does not match the current project version.
- Never use cached layers — always `--no-cache --pull`.
- Never modify source code from this skill.
- Never `podman restart` to pick up a new image. Stop, remove, redeploy.
- Never skip the permission reset after creating or modifying files inside the container.
- Never declare a deploy successful without the three post-deploy verification checks passing.
