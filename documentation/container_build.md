# Container Build & Deployment

The canonical reference for building, publishing, and deploying hnotes as
containers. Supersedes the older, single-container `containerfile.md` and
`deployment.md` — the current architecture is a **two-container pod**
(backend + frontend) run rootless under Podman.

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
  `/api/health`) instead of shipping curl.
- Takes a `VERSION` build-arg (stamped into the OCI `image.version` label).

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
  environment (compose vs. pod). SPA routes fall through to `/index.html`;
  `/healthz` is a static 200 for the container health check.

## Versioning — the sources of truth

Versions are **not** auto-derived; keep these in sync when you cut a release:

**Backend** (`X` = e.g. `0.33.0`)
- `Cargo.toml` → `version = "X"`
- `docker-compose.yml` → `backend.image: hnotes-backend:X` and `build.args.VERSION: "X"`
- `deploy/quadlet/hnotes-backend.container` → `Image=ghcr.io/agentnoise/hnotes-backend:X`

**Frontend** (`Y` = e.g. `0.52.1`)
- `frontend/package.json` → `"version": "Y"`
- `docker-compose.yml` → `frontend.image: hnotes-frontend:Y`
- `deploy/quadlet/hnotes-frontend.container` → `Image=ghcr.io/agentnoise/hnotes-frontend:Y`

The two images version **independently** — a frontend-only change bumps only
`Y`.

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
  --build-arg VERSION=0.33.0 \
  -t hnotes-backend:0.33.0 .

# Frontend — build context is ./frontend
podman build -f frontend/Containerfile \
  -t hnotes-frontend:0.52.1 ./frontend
```

## Publish to GHCR (manual)

There is **no CI pipeline for the container images** — only
`.github/workflows/desktop-release.yml` (the Tauri desktop build). Images are
built and pushed by hand to `ghcr.io/agentnoise/…`:

```sh
# 1. Authenticate (needs a PAT with write:packages)
echo "$GHCR_PAT" | podman login ghcr.io -u <github-user> --password-stdin

# 2. Tag the local images for GHCR
podman tag hnotes-backend:0.33.0  ghcr.io/agentnoise/hnotes-backend:0.33.0
podman tag hnotes-frontend:0.52.1 ghcr.io/agentnoise/hnotes-frontend:0.52.1

# 3. Push
podman push ghcr.io/agentnoise/hnotes-backend:0.33.0
podman push ghcr.io/agentnoise/hnotes-frontend:0.52.1
```

Push to the **same tag** to let `podman auto-update` re-pull on deployed hosts
(the quadlet units set `AutoUpdate=registry`).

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

Update a running deployment by pushing a new image to the same tag and running
`podman auto-update` (or bumping the tag in the unit + `daemon-reload`).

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
3. Build/tag/push the changed image(s) to GHCR.
4. Ensure the quadlet unit tag(s) match the pushed tag(s).
5. On the host: `podman auto-update` (same tag) or `daemon-reload` + restart
   (new tag).

## Troubleshooting

- **Data dir permission denied** — the pod's `UserNS=keep-id:uid=1000,gid=1000`
  must map to the host user that owns the bind-mount target. Check ownership of
  `~/.config/containers/hnotes`.
- **Frontend 502 on first load** — nginx started before the backend was
  listening; harmless and clears on retry (compose uses plain `depends_on`).
- **Health check "unhealthy"** — the backend probe is `hnotes-backend
  --health-check` (TCP to `/api/health`); confirm the backend is up and
  `HNOTES_PORT` matches.
- **`AutoUpdate` didn't pull** — it only re-pulls when the image tag is
  unchanged but the registry digest moved; a brand-new tag needs a unit edit +
  `daemon-reload`.
