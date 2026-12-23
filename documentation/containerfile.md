# Containerfile Documentation

> **See [`container_build.md`](container_build.md) for the canonical, current build/publish/deploy guide** (the two-container backend + frontend pod). This page documents the backend `Containerfile` internals only and predates the frontend image; some details (single-container framing) are historical.

## Overview

The `Containerfile` in the project root provides a multi-stage build for rootless Podman (or Docker) deployment of the hnotes-backend.

## Build Stages

### Stage 1: Builder (`rust:1.85.0-bookworm`)

- Pins Rust version to `1.85.0` for reproducible builds (Edition 2024 support required by getrandom-0.4.2+)
- Copies `Cargo.toml` and `Cargo.lock` first for dependency caching
- Uses a dummy `main.rs` to build dependencies separately (layer caching optimization)
- Cleans up dummy binary artifacts (`target/release/hnotes-backend*`, `target/release/deps/hnotes_backend*`) to avoid cache contamination
- Copies actual source code and forces rebuild with `find src/ -exec touch {} +`

### Stage 2: Runtime (`debian:bookworm-slim`)

- Minimal runtime image with **only** `ca-certificates` (no curl, no libssl3)
- Creates `hnotes` user with **fixed UID/GID 1000** for reproducible volume permissions
- Copies the release binary from the builder stage
- Creates `/home/hnotes/data` directory with proper ownership
- Includes OCI standard labels for image metadata

## Health Check

The container uses a built-in `--health-check` CLI flag instead of curl:

```dockerfile
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["hnotes-backend", "--health-check"]
```

The `--health-check` flag connects to the configured port using a raw TCP socket, sends a minimal HTTP GET request to `/api/v1/auth/status` (which needs no sign-in), and checks for a `200 OK` response. This avoids the need for curl or any external HTTP client in the runtime image.

The port defaults to `9080` but can be overridden via the `HNOTES_PORT` environment variable.

## Configuration

### Environment Variables

| Variable          | Default               | Description                                   |
| ----------------- | --------------------- | --------------------------------------------- |
| `HNOTES_PORT`     | `9080`                | Listening port (non-privileged)               |
| `HNOTES_DATA_DIR` | `/home/hnotes/data`   | Data directory path                           |
| `RUST_LOG`        | `hnotes_backend=info` | Log level (see logging.md for format options) |

### Ports

- **9080** — Non-privileged HTTP port for the API

### Volumes

- `/home/hnotes/data` — Persistent data directory for markdown notes

**Important**: Always mount this volume explicitly with `-v`. Anonymous volumes created by the VOLUME directive will persist and consume disk space.

### OCI Labels

| Label                                  | Value                            |
| -------------------------------------- | -------------------------------- |
| `org.opencontainers.image.title`       | `hnotes-backend`                 |
| `org.opencontainers.image.description` | `WYSIWYG markdown notes backend` |
| `org.opencontainers.image.version`     | Build ARG `${VERSION}`           |
| `org.opencontainers.image.vendor`      | `hnotes`                         |
| `org.opencontainers.image.licenses`    | `MIT`                            |

## Build & Deploy

### Build

```bash
podman build --no-cache --pull -t hnotes-backend:latest .
```

### Run

```bash
podman run -d \
  --name hnotes-backend \
  --restart=unless-stopped \
  -p 9080:9080 \
  -v /path/to/data:/home/hnotes/data:Z
  hnotes-backend:latest
```

### Rollback

Before overwriting `hnotes-backend:latest`, preserve the current image:

```bash
podman tag hnotes-backend:latest hnotes-backend:rollback || true
```

### Verify

After deployment, confirm the container is healthy:

1. `podman ps` — Container is running, not restarting
2. `podman logs hnotes-backend` — Clean startup, no panics or error-level logs
3. `curl http://localhost:9080/api/v1/auth/status` — answers without signing in

If verification fails, roll back:

```bash
podman stop hnotes-backend && podman rm hnotes-backend
podman run -d --name hnotes-backend --restart=unless-stopped -p 9080:9080 -v /path/to/data:/home/hnotes/data:Z hnotes-backend:rollback
```

## Security Considerations

- **Non-root execution**: Container runs as `hnotes` user (UID 1000, GID 1000)
- **Minimal image**: Only `ca-certificates` installed — no curl, no libssl3, no unnecessary packages
- **Non-privileged port**: Listens on 9080 (above 1024)
- **Health check**: Built-in `--health-check` CLI flag (no external HTTP client needed)
- **Fixed UID/GID**: 1000:1000 for reproducible volume permissions across rebuilds
- **Root warning**: Application logs a warning if run as root

## Cross-Platform

The Containerfile uses `docker.io/library/rust:1.85.0-bookworm` as the builder base, which is Linux-only. Windows deployment should use a native binary build rather than containerization.

The `--health-check` flag uses `std::net::TcpStream` which is cross-platform and works on both Windows and Linux.
