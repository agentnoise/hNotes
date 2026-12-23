# Container Build & Deployment

The canonical reference for building, publishing, and deploying hnotes as
containers. Supersedes the older, single-container `containerfile.md` and
`deployment.md` — the current architecture is a **two-container pod**
(backend + frontend) run rootless under Podman.

> Just want to run hnotes on a server? See [`install_server.md`](install_server.md),
> which uses the published images. This page is for building and publishing them.
>
> Prefer a single downloadable installer instead? See `desktop_build.md` (§68
> Tauri build). This doc is the container path.

## Architecture

Two images run together in one Podman **pod** so they share a network
namespace:

```
                   host :8383
                       │
                       ▼
   ┌───────────────────────────────────────────── pod "hnotes" ──┐
   │                                                              │
   │   hnotes-frontend (nginx :8080)                              │
   │     • serves the Svelte SPA (static dist/)                   │
   │     • proxies /api/  ──►  127.0.0.1:9080                     │
   │                                                              │
   │   hnotes-backend (Rust binary :9080, internal)              │
   │     • REST API + data on a bind-mounted volume              │
   │                                                              │
   └──────────────────────────────────────────────────────────────┘
```

- Only the frontend port is published (`8383 → 8080`). The backend's `9080`
  stays internal to the pod.
- Because pod members share a netns, the frontend reaches the backend over
  **`127.0.0.1:9080`**, not by hostname.

## The two images

| Image | Source | Base (build → runtime) | Listens |
| ----- | ------ | ---------------------- | ------- |
| `hnotes-backend` | `./Containerfile` | `rust:1.92-bookworm` → `debian:bookworm-slim` | `9080` |
| `hnotes-frontend` | `./frontend/Containerfile` | `node:22-bookworm-slim` → `nginxinc/nginx-unprivileged:1.27-alpine` | `8080` |

Both are multi-stage: compile/bundle in a fat builder image, copy only the
artifact into a slim runtime.

### Backend (`Containerfile`)

- Manifests (`Cargo.toml`/`Cargo.lock`) are copied first and dependencies built
  against a dummy `main.rs`, so the dependency layer caches across source-only
  changes. The dummy build artifacts are then cleaned to avoid cache
  contamination, and `find src/ -exec touch {} +` forces a real rebuild.
- Runtime image installs **only `ca-certificates`** — no curl, no libssl3.
- Runs as a non-root `hnotes` user with **fixed UID/GID 1000** (so the
  bind-mounted data dir has predictable ownership).
- Health check uses the binary's own `--health-check` flag (a raw-TCP GET to
  `/api/v1/auth/status`) instead of shipping curl.
- Stops on SIGTERM: requests in progress get up to five seconds to finish.
- Takes a `VERSION` build-arg (stamped into the OCI `image.version` label).
  The `ARG` is declared in the runtime stage (build args don't cross `FROM`);
  without `--build-arg` the label reads `dev`.

### Frontend (`frontend/Containerfile`)

- `npm ci` runs the postinstall hook that copies `sql-wasm` into `public/`, then
  `npm run build` produces `dist/`.
- Runtime is the **unprivileged** nginx image (non-root, listens on `8080`) so
  it works under the pod's `UserNS=keep-id` remap — the stock nginx image wants
  container-root to write `/var/cache/nginx` and bind `:80`, which the remap
  takes away.
- `nginx.conf` is installed as an **envsubst template**
  (`/etc/nginx/templates/default.conf.template`). At startup nginx substitutes
  `${BACKEND_UPSTREAM}` into `proxy_pass`, so the upstream is configurable per
  environment (compose vs. pod). The name is looked up again while nginx runs
  (`resolver`, filled from `/etc/resolv.conf` by the image's entrypoint), so a
  restarted or updated backend container is found at its new address. SPA routes fall through to `/index.html`;
  `/healthz` is a static 200 for the container health check.

## Versioning — the sources of truth

Versions are **not** auto-derived; keep these in sync when you cut a release:

**Backend** (`X` = e.g. `0.34.0`)
- `Cargo.toml` → `version = "X"`
- `docker-compose.yml` → `build.args.VERSION: "X"` (stamps the OCI label)

**Frontend** (`Y` = e.g. `0.56.1`)
- `frontend/package.json` → `"version": "Y"`

The deploy files track **`:latest`**, not a version tag, so they need no edit
per release:
- `docker-compose.yml` → `hnotes-backend:latest`, `hnotes-frontend:latest`
- `deploy/quadlet/hnotes-*.container` → `Image=ghcr.io/agentnoise/hnotes-*:latest`
  with `AutoUpdate=registry`

Every release is therefore pushed under **two tags**: the version (`X`/`Y`, for
history and rollback) and `latest` (what deployed hosts pull).

The two images version **independently** — a frontend-only change bumps only
`Y` and rebuilds only the frontend image.

## Build locally

### With compose (both images at once)

```sh
# from the repo root
podman compose up -d --build      # build + run backend + frontend
podman compose logs -f            # tail logs
podman compose down               # stop
```

Then open **http://localhost:8383**. Data persists to `./data` on the host
(bind-mounted with `:Z` for SELinux relabeling — a harmless no-op on
Arch/Debian).

> **HEALTHCHECK note:** Podman builds OCI images by default, and the OCI format
> strips the Dockerfile `HEALTHCHECK`. The backend healthcheck is therefore
> declared at the **compose level** (and via `HealthCmd=` in the quadlet unit),
> which is honored regardless of image format.

### Building an image by hand

```sh
# Backend — pass VERSION so the OCI label is stamped correctly
podman build -f Containerfile \
  --build-arg VERSION=0.34.0 \
  -t hnotes-backend:0.34.0 -t hnotes-backend:latest .

# Frontend — build context is ./frontend
podman build -f frontend/Containerfile \
  -t hnotes-frontend:0.56.1 -t hnotes-frontend:latest ./frontend
```

## Publish to GHCR (manual)

There is **no CI pipeline for the container images** — only
`.github/workflows/desktop-release.yml` (the Tauri desktop build). Images are
built and pushed by hand to `ghcr.io/agentnoise/…`:

```sh
# 1. Authenticate: a CLASSIC PAT with write:packages. Fine-grained tokens and
#    the account password are refused (403). If the GitHub CLI is logged in,
#    `gh auth refresh -s write:packages` then pipe `gh auth token` in instead.
echo "$GHCR_PAT" | podman login ghcr.io -u <github-user> --password-stdin

# 2. Tag the local image for GHCR: the version AND latest
#    (frontend shown; the backend is the same with hnotes-backend:X)
podman tag hnotes-frontend:0.56.1 ghcr.io/agentnoise/hnotes-frontend:0.56.1
podman tag hnotes-frontend:0.56.1 ghcr.io/agentnoise/hnotes-frontend:latest

# 3. Push both tags
podman push ghcr.io/agentnoise/hnotes-frontend:0.56.1
podman push ghcr.io/agentnoise/hnotes-frontend:latest
```

Deployed hosts pull `:latest` (the quadlet units set `AutoUpdate=registry`), so
pushing a new image under `latest` is what reaches them; `podman auto-update`
on the host re-pulls it.

## Deploy with Quadlet (systemd, rootless)

The units in `deploy/quadlet/` describe a systemd-managed pod. Install them to
the rootless user path (or `/etc/containers/systemd/` for system-wide):

```sh
mkdir -p ~/.config/containers/systemd
cp deploy/quadlet/hnotes.pod \
   deploy/quadlet/hnotes-backend.container \
   deploy/quadlet/hnotes-frontend.container \
   ~/.config/containers/systemd/

systemctl --user daemon-reload
systemctl --user start hnotes-pod.service
```

What the units do:

- **`hnotes.pod`** — names the pod, publishes `8383:8080`, and sets
  `UserNS=keep-id:uid=1000,gid=1000` so the backend (UID 1000 in-container) maps
  to the host user and can write the bind-mounted data dir you own.
- **`hnotes-backend.container`** — pulls `ghcr.io/agentnoise/hnotes-backend:<X>`,
  bind-mounts `%h/.config/containers/hnotes` → `/home/hnotes/data:Z`, sets the
  `HNOTES_*` env, and a `HealthCmd`.
- **`hnotes-frontend.container`** — pulls the frontend image, sets
  `BACKEND_UPSTREAM=127.0.0.1:9080` (shared netns), and `Requires=`/`After=` the
  backend service.

Update a running deployment by pushing the new image as `:latest` and running
`podman auto-update` on the host. To pin a host to a specific version instead,
set the version tag in the unit + `daemon-reload` (and change it back to
`:latest` to resume auto-updates).

### Runtime configuration (env vars)

| Variable          | Default               | Notes |
| ----------------- | --------------------- | ----- |
| `HNOTES_PORT`     | `9080`                | Backend listen port (internal) |
| `HNOTES_DATA_DIR` | `/home/hnotes/data`   | Data dir (the mounted volume) |
| `HNOTES_LOG_LEVEL`| `info`                | |
| `HNOTES_LOG_FORMAT`| `json`               | `json` or `pretty` (see `logging.md`) |
| `RUST_LOG`        | `hnotes_backend=info` | Fine-grained tracing filter |
| `BACKEND_UPSTREAM`| `backend:9080`        | Frontend only — nginx proxy target (`127.0.0.1:9080` in the pod) |

## Release checklist

1. Bump versions in the sources of truth above (backend and/or frontend).
2. `podman compose up -d --build` and smoke-test at http://localhost:8383.
3. Build the changed image(s) and push each to GHCR under **both** its version
   tag and `latest`.
4. Verify: `podman pull ghcr.io/agentnoise/hnotes-<name>:latest` returns the
   new image ID. For the backend, also check the label:
   `podman inspect hnotes-backend:X --format '{{index .Labels "org.opencontainers.image.version"}}'`
   should print `X`, not `dev`.
5. On the host: `podman auto-update`.

## Troubleshooting

- **Data dir permission denied** — the pod's `UserNS=keep-id:uid=1000,gid=1000`
  must map to the host user that owns the bind-mount target. Check ownership of
  `~/.config/containers/hnotes`.
- **Frontend 502 on first load** — nginx started before the backend was
  listening; harmless and clears on retry (compose uses plain `depends_on`).
- **Health check "unhealthy"** — the backend probe is `hnotes-backend
  --health-check` (TCP to `/api/v1/auth/status`); confirm the backend is up and
  `HNOTES_PORT` matches.
- **`AutoUpdate` didn't pull** — it only re-pulls when the unit's tag
  (`latest`) points at a new registry digest. Check that the new image was
  pushed as `latest`, not only under its version tag.
