---
name: hnotes-frontend-build
description: Use when building, rebuilding, or deploying the hnotes TypeScript frontend container after the code review has produced an approved critique. Triggers on requests to build the hnotes frontend, rebuild the frontend container, deploy the hnotes UI, or release the hnotes frontend. Verifies critique/frontend_critique.md shows status approved before running. Do not use for backend builds (use hnotes-backend-build), code modification (use hnotes-frontend-dev), or any review work.
---

# hnotes Frontend Build and Deploy

Force-rebuild and redeploy the hnotes frontend container. The **only** path that touches the running frontend container, and runs only after the code review has signed off.

## Hard Precondition

Before running anything, read the critique file and confirm:

**`critique/frontend_critique.md`:**

- File exists.
- Frontmatter shows `status: approved`.
- `reviewed_version` matches the current project version.

If any of these checks fails, **do not build**. Surface the failure and return control:

- Code critique missing or `changes_requested` → `hnotes-frontend-review`.
- Critique approved but version mismatched → re-review the newer code.

## Local Development Fast Path

Container deployment is **deprioritized**. For local development, this skill's only responsibility is verifying tests pass:

```bash
cd frontend && npx vitest run
```

If tests pass and the user is running locally (not in a container), the build is complete. Skip container steps.

## Build and Deploy Procedure

Follow [references/build-and-test.md](./references/build-and-test.md) for exact commands. High-level sequence:

1. Run the full test suite one final time. All tests must pass.
2. Force a full container rebuild with no cache and a fresh base image pull.
3. Stop the existing container.
4. Remove the existing container. Do not rely on `podman restart`.
5. Redeploy the freshly built image with configured name, port, and restart policy.
6. Run post-deploy verification: process running, logs clean, the app loads in a browser and the editor renders.

## On Verification Failure

1. Roll back to the `hnotes-frontend:rollback` tag.
2. Hand off to `hnotes-frontend-review` (for functional failures), with the failure recorded as a P1 item.
3. Do not retry until a fresh approval is produced from the reviewer.

## Non-Negotiables

- Never build without `critique/frontend_critique.md` showing `status: approved`.
- Never build if `reviewed_version` does not match the current project version.
- Never use cached layers — always `--no-cache --pull`.
- Never modify source code from this skill.
- Never `podman restart` to pick up a new image. Stop, remove, redeploy.
- Never skip the permission reset after creating or modifying files inside the container.
- If `npm install` fails with EACCES, reset permissions per the permission reset procedure before retrying.
- Never declare a deploy successful without post-deploy verification.
