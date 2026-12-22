# Desktop Build / Installers (§68)

hnotes ships two ways from one codebase:

- **Self-hosted / hostable** (primary) — the two-container Podman pod (nginx +
  backend). Built with a plain `cargo build --release`. Unaffected by any of the
  below.
- **Standalone desktop app** — a single native installer per OS, built with
  Tauri. This doc covers that path.

The desktop app is a thin **Tauri** window over the app's own local server: the
backend is compiled with the `embed-ui` Cargo feature so one binary serves both
the SPA and the API on a loopback port, and the window points at it. See
`goals/68-standalone-desktop-app.md` for the architecture and decisions.

## Layout

```
src-tauri/                 # the desktop shell (standalone Cargo crate)
├── src/main.rs            # spawn backend sidecar, open window at its URL
├── tauri.conf.json        # bundle config (externalBin sidecar, icons)
├── capabilities/          # tauri capabilities (core defaults only)
├── icons/                 # app icons (generated from frontend favicon)
├── build-sidecar.sh       # build the fused backend + stage as the sidecar
└── build-installers.sh    # full pipeline: SPA -> sidecar -> OS bundles
```

`src-tauri/` is its own Cargo workspace (empty `[workspace]` table) so it never
attaches to the backend crate at the repo root — the container build, which
copies only `src/` + manifests, is completely isolated from it.

## Prerequisites

- **Rust** + **Node** (Tauri CLI comes from the repo-root `npm install`).
- **Linux webview deps**: `webkit2gtk-4.1`, `gtk+-3.0`, `libsoup-3.0`,
  `javascriptcoregtk-4.1` (Tauri v2). On Debian/Ubuntu:
  `libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev librsvg2-dev
  libayatana-appindicator3-dev`.
- **Windows**: WebView2 runtime (preinstalled on Win11), MSVC toolchain.
- **macOS**: Xcode command-line tools.

## Build

One command (host OS):

```sh
npm install                    # once, at repo root — installs the Tauri CLI
./src-tauri/build-installers.sh
```

That (1) builds the SPA (`frontend/dist/`, embedded into the sidecar at compile
time), (2) builds the release backend with `--features embed-ui` and stages it
as `src-tauri/binaries/hnotes-backend-<target-triple>`, then (3) runs
`tauri build`. Artifacts land in `src-tauri/target/release/bundle/`:

| OS      | Formats                          |
| ------- | -------------------------------- |
| Linux   | `.deb`, `.rpm`, `.AppImage`      |
| Windows | `.msi`, NSIS `.exe`              |
| macOS   | `.app`, `.dmg`                   |

To build a subset: `./src-tauri/build-installers.sh --bundles deb,appimage`.

### The `binaries/` sidecar is a build artifact

It's gitignored — reproduce it any time with `./src-tauri/build-sidecar.sh`
(add `--debug` for a fast, large debug sidecar). The sidecar embeds
`frontend/dist/`, so run the frontend build first (the wrapper does this).

## Releases

`.github/workflows/desktop-release.yml` builds the Linux and Windows installers
on GitHub. macOS isn't built there.

1. Merge the change with its version bump. The installers take their version from
   `Cargo.toml`.
2. Push a tag with that version: `git tag v0.62.0 && git push origin v0.62.0`.
   The workflow stops if the tag and `Cargo.toml` differ.
3. It creates a **draft** release with the installers, `SHA256SUMS` and the text
   of `.github/release-notes.md`. Check it, then publish it.

Run the workflow by hand (Actions → desktop-release → Run workflow) to build
without a release; the installers are then artifacts of the run. Either way,
`src-tauri/smoke-test.sh` first starts the bundled server on each system and
checks that it serves the app and the API.

## Gotchas

- **"failed to run linuxdeploy" on a recent distro** (Arch and others): the
  `strip` inside linuxdeploy can't read newer libraries. Build with
  `NO_STRIP=1 ./src-tauri/build-installers.sh`; the AppImage comes out larger.
- **AppImage + FUSE.** `linuxdeploy` (the AppImage packager) is itself an
  AppImage and can't FUSE-mount inside many CI/container environments, failing
  with `failed to run linuxdeploy`. The wrapper sets `APPIMAGE_EXTRACT_AND_RUN=1`
  to extract-and-run instead. End users *running* the produced `.AppImage` still
  need FUSE (standard).
- **Data location.** The desktop build defaults `data_dir` to the OS per-user
  data dir (`~/.local/share/hnotes`, `%APPDATA%\hnotes`,
  `~/Library/Application Support/hnotes`). Override with `HNOTES_DATA_DIR`.
- **Loopback only.** The desktop backend binds `127.0.0.1` (never the LAN) and
  falls back to an ephemeral port if the default is taken; the shell discovers
  the real port from the backend's `HNOTES_LISTENING_ON=<url>` stdout line.
- **Flatpak.** Tauri's bundler emits deb/rpm/AppImage natively; Flatpak is a
  separate manifest-based build (wrap the `.deb` or binary) and is **not yet
  wired up** — tracked as remaining Phase 3 work.
- **Code signing / notarization.** Unsigned by default. macOS notarization and
  Windows Authenticode are an ops decision (certs) — a non-goal for v1.

## Verified

On Linux (webkit2gtk-4.1 2.52): `.deb`, `.rpm`, and `.AppImage` all build; the
`.AppImage` launches, spawns the bundled backend, and renders the hnotes SPA in
a native window served from the loopback backend.
