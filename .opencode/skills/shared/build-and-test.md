# Build, Test, and Deploy Procedures

Shared technical reference for the hnotes project. Used by all hnotes skills that need to run tests, build, or deploy.

## Local Development (Primary Workflow)

Container deployment is **deprioritized** per project decisions. Use local development for day-to-day work.

### Backend

```bash
cd ~/Documents/a0data/projects/project_1 && cargo build && cargo run
```

### Frontend

```bash
cd ~/Documents/a0data/projects/project_1/frontend && npm install && npm run dev
```

- Local dev port (backend): 9080 (per config.yaml)
- Local dev port (frontend): 5173 (Vite default, proxies /api/v1 → localhost:9080)
- Container port: 8080 (for future deployment)

### Running Tests

Backend:
```bash
cargo test --all
```

Frontend:
```bash
cd frontend && npx vitest run
```

## Permission Reset (Mandatory)

Files created inside the Docker container are owned by root:root, preventing the host user (UID 1000) from accessing them. Run this after any file creation or modification inside the container:

```bash
chown -R 1000:1000 /a0/usr/projects/project_1/ && chmod -R u+rwX,go+rX /a0/usr/projects/project_1/
```

If `npm install` or `cargo build` fails with EACCES on the host, run from the host:
```bash
cd ~/Documents/a0data/projects/project_1 && sudo chown -R max:max . && sudo chmod -R u+rwX,go+rX .
rm -rf frontend/node_modules frontend/package-lock.json
```

## Running the Test Suite

Run the full unit test suite from the project root:

```bash
cargo test --all
```

Requirements for a passing run:

- Every test must pass. No `ignored` tests added solely to bypass failures.
- Compiler warnings are treated as failures during the review and build steps:

```bash
cargo build --all-targets -- -D warnings
```

If a test depends on a library whose behavior was not previously verified, write a small probe test isolating that library's call surface before relying on it in feature code.

## Forced Full Rebuild of the Container

Cache reuse has caused stale-build problems. Always force a clean rebuild:

```bash
podman build --no-cache --pull -t hnotes-backend:latest .
```

Notes:

- `--no-cache` discards all intermediate layers.
- `--pull` ensures the base image is re-fetched rather than using a stale local copy.
- Tag explicitly. Do not rely on dangling images.
- Before overwriting `hnotes-backend:latest`, retag the existing image as `hnotes-backend:rollback` so a known-good version is preserved.

```bash
podman tag hnotes-backend:latest hnotes-backend:rollback || true
```

## Removing and Redeploying the Container

After a successful rebuild, the existing container must be removed before redeploy. Do not use `podman restart` — it will not pick up the new image.

```bash
# Stop and remove the running container
podman stop hnotes-backend || true
podman rm hnotes-backend || true

# Redeploy from the freshly built image
podman run -d \
  --name hnotes-backend \
  --restart=unless-stopped \
  -p 8080:8080 \
  hnotes-backend:latest
```

Adjust the port and any volume mounts to match the current `requirements.md` and project deployment configuration.

## Post-Deploy Verification

After redeploy, confirm the container is healthy before considering the release complete:

1. `podman ps` — confirm the container is running and not in a restart loop.
2. `podman logs hnotes-backend` — confirm clean startup, no panics, no error-level log lines.
3. Hit a known-good endpoint (for example a health check or a simple GET) and confirm the expected response and status code.

If any of the three checks fails, the deploy is not successful. Roll back to the `hnotes-backend:rollback` tag:

```bash
podman stop hnotes-backend && podman rm hnotes-backend
podman run -d --name hnotes-backend --restart=unless-stopped -p 8080:8080 hnotes-backend:rollback
```

Then return control to the review skill with the failure recorded as a new P1 critique item.

## Cross-Platform Note

The hnotes backend must build and run on both Windows and Linux. When testing locally on Linux (rootless Podman), do not introduce path handling, line-ending assumptions, or filesystem semantics that will break on Windows. If a fix is platform-conditional, document it explicitly.
