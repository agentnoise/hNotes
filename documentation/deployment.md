# Deployment Guide: Rootless Podman

> **Installing hnotes on a server? See [`install_server.md`](install_server.md).**
>
> **Superseded by [`container_build.md`](container_build.md)** for the current two-container (backend + frontend) pod build, GHCR publishing, and Quadlet deploy. This page describes an earlier single-container flow and is kept for reference.

## Local Development

For current development, run the backend directly:

```bash
cargo run
```

The server starts on port 9080 by default. Configure via `config.yaml` or `HNOTES_` environment variables.

## 🏗️ Building the Container Image

A multi-stage `Containerfile` is provided in the project root for rootless Podman (or Docker) deployment.

### Build Command

```bash
podman build --no-cache --pull -t hnotes-backend:latest .
```

Notes:

- `--no-cache` discards all intermediate layers for a clean build
- `--pull` ensures the base image is re-fetched rather than using a stale local copy
- Tag explicitly. Do not rely on dangling images

### Rollback

Before overwriting `hnotes-backend:latest`, preserve the current image:

```bash
podman tag hnotes-backend:latest hnotes-backend:rollback || true
```

### Containerfile Details

- **Stage 1** (`rust:1.85.0-bookworm`): Builds the release binary with dependency caching
- **Stage 2** (`debian:bookworm-slim`): Minimal runtime with only `ca-certificates`
- **Non-root user**: Runs as `hnotes` user with fixed UID/GID 1000
- **Health check**: Built-in `--health-check` CLI flag (no curl dependency)
- **Volume**: `/home/hnotes/data` for persistent storage
- **OCI Labels**: Standard metadata labels for registries

See `documentation/containerfile.md` for full details.

## 🚀 Running the Container

### Basic Run

```bash
podman run -d \
  --name hnotes-backend \
  --restart=unless-stopped \
  -p 9080:9080 \
  -v /path/to/data:/home/hnotes/data:Z \
  hnotes-backend:latest
```

### Port Mapping

By default, hnotes binds to port `9080`. Since rootless containers cannot bind to privileged ports (below 1024), always use non-privileged ports.

### Volume Mounts & Permissions

The data directory must be mounted from the host, and every workspace must be inside it. Anything else in the container is deleted when it is replaced. See "Keep your notes on a mapped volume" in `documentation/install_server.md`.

- **Mount Path**: `/home/hnotes/data`
- **SELinux Labeling**: Use the `:Z` flag (as shown above) for Podman/SELinux compatibility
- **Ownership**: The container runs as UID 1000. Ensure the host directory is owned by UID 1000
- **UID/GID**: Fixed at 1000:1000 for reproducible volume permissions

## ✅ Post-Deploy Verification

After deployment, confirm the container is healthy:

1. `podman ps` — Container is running, not restarting
2. `podman logs hnotes-backend` — Clean startup, no panics or error-level logs
3. `curl http://localhost:9080/api/v1/auth/status` — answers without signing in

If verification fails, roll back:

```bash
podman stop hnotes-backend && podman rm hnotes-backend
podman run -d --name hnotes-backend --restart=unless-stopped -p 9080:9080 -v /path/to/data:/home/hnotes/data:Z hnotes-backend:rollback
```

## 🛡️ Security Considerations

### Rootless Execution

Running hnotes in a rootless container ensures that even if the application is compromised, the attacker does not have root access to the host system. The application includes a startup check that warns the operator if the process is running as the root user.

### Container Security

- **Non-root user**: Container runs as `hnotes` user (UID 1000, GID 1000), not root
- **Minimal image**: Only `ca-certificates` installed in runtime image (no curl, no libssl3)
- **Non-privileged port**: Listens on 9080 (above 1024)
- **Health check**: Built-in `--health-check` CLI flag (no external HTTP client needed)
- **No unnecessary packages**: Runtime image contains only the hnotes-backend binary and ca-certificates

### Configuration Overrides

Settings can be overridden via environment variables using the `HNOTES_` prefix:

- `HNOTES_PORT`: Change the listening port
- `HNOTES_DATA_DIR`: Change the path to the notes storage
- `RUST_LOG`: Change log level and format (see `documentation/logging.md`)
