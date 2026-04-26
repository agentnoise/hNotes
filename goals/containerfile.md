# P0-1: Containerfile/Dockerfile for Rootless Podman Deployment — **DEPRIORITIZED**

## Goal
Create a production-ready Containerfile for the hnotes-backend that supports rootless Podman deployment.

**DEPRIORITIZED**: Container deployment work (Containerfile, Dockerfile, podman build/run) is deprioritized. The backend will be developed and tested locally (`cargo run` on port 9080) first. Container deployment will be addressed later once the backend is fully stable and all features are complete.

## Tasks
- [x] Create multi-stage Containerfile (Rust build → minimal runtime)
- [x] Configure non-root user for rootless execution (fixed UID/GID 1000)
- [x] Expose port 8080 (non-privileged)
- [x] Set up data volume mount point
- [x] Add health check using built-in --health-check CLI flag (no curl dependency)
- [x] Create .dockerignore for build context optimization
- [x] Bump version to 0.4.3
- [x] Add --health-check CLI flag to main.rs (raw TCP socket, no reqwest)
- [x] Add health check unit tests
- [x] Create containerfile.md documentation
- [x] Update deployment.md to reference Containerfile
- [x] Code review round 1: 3 CRITICAL, 6 MODERATE, 7 MINOR issues identified
- [x] Fix C1: Remove libssl3 (no crate needs OpenSSL)
- [x] Fix C2: Replace curl with built-in --health-check CLI flag
- [x] Fix C3: Pin UID/GID to 1000 for reproducible volume permissions
- [x] Fix M1: Add OCI image labels
- [x] Fix M2: Add config.yaml to .dockerignore
- [x] Fix M3: Add VOLUME warning comment
- [x] Fix M4: Clean dummy build artifacts from target/
- [x] Fix M5: No apt-get upgrade needed (only ca-certificates)
- [x] Fix M6: Fix truncated documentation
- [x] Fix m4: Full semver pin for Rust (1.82.0)
- [x] Fix m5: Use find -exec touch for rebuild trigger
- [x] Fix m7: Fix rollback volume mount in deployment.md
- [ ] Verify container builds with `podman build` (podman not available in dev environment)
- [ ] Verify container runs and health check passes (podman not available in dev environment)

## Acceptance Criteria
- Container builds with `podman build --no-cache --pull -t hnotes-backend:latest .`
- Container runs as non-root user (UID 1000, GID 1000)
- Application listens on port 8080
- Data directory is volume-mountable
- Root warning log appears if run as root
- No unnecessary packages in runtime image (only ca-certificates)
- Health check uses built-in --health-check flag (no curl)

**NOTE**: These acceptance criteria are deferred until container deployment is re-prioritized. Current development focus is local `cargo run` on port 9080.

## Files Changed
- `/a0/usr/projects/project_1/src/main.rs` — Added --health-check CLI flag with raw TCP socket health check
- `/a0/usr/projects/project_1/Containerfile` — New: multi-stage build for rootless Podman (all review fixes applied)
- `/a0/usr/projects/project_1/.dockerignore` — New: build context exclusions (includes config.yaml, *.md, LICENSE*)
- `/a0/usr/projects/project_1/Cargo.toml` — Version bumped to 0.4.3
- `/a0/usr/projects/project_1/documentation/containerfile.md` — New: Containerfile documentation
- `/a0/usr/projects/project_1/documentation/deployment.md` — Updated: references Containerfile, fixed rollback volume mount

## Notes
- **DEPRIORITIZED**: Container build/run verification is deferred until backend is feature-complete and stable.
- Podman/Docker is not available in the development environment, so container build/run verification must be done during deployment
- The Containerfile uses a dependency caching strategy (dummy main.rs) for faster rebuilds
- Runtime image is debian:bookworm-slim with only ca-certificates installed
- Health check uses std::net::TcpStream (no external HTTP client needed)
- Fixed UID/GID 1000:1000 for reproducible volume permissions across rebuilds
- OCI labels included for container registry metadata
- Local development runs via `cargo run` on port 9080
