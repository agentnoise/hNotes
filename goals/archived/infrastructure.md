# Infrastructure & Core System Goals

**Objective**: Establish a stable, secure, and cross-platform foundation for the hnotes backend that supports rootless containerization and structured observability.

**Reference**: `requirements.md` -> Phase 1: Infrastructure & Core System

---

### [x] Goal 1: Project Initialization
- **Tasks**:
    - Initialize Rust project using `cargo`.
    - Configure `Cargo.toml` with core dependencies: `tokio` (async runtime), `serde` (serialization), `axum` (web framework).
    - Establish directory structure: `src/main.rs`, `src/config.rs`, `src/logging.rs`, `src/storage/`.
- **Acceptance Criteria**:
    - Project compiles successfully with `cargo build`.
    - Basic "Hello World" server starts and listens on a port.
- **Priority**: P0
- **Dependencies**: None

### [x] Goal 2: Structured Logging
- **Tasks**:
    - Integrate the `tracing` crate for asynchronous logging.
    - Implement `tracing-subscriber` to format logs for stdout/stderr.
    - Create a logging utility that supports levels: `DEBUG`, `INFO`, `WARN`, `ERROR`.
- **Acceptance Criteria**:
    - Logs are output in a structured format (JSON or human-readable) to stdout.
    - Changing the log level via environment variable affects the output.
- **Priority**: P0
- **Dependencies**: Goal 1

### [x] Goal 3: Configuration System
- **Tasks**:
    - Implement a configuration struct using `serde`.
    - Support loading configuration from a `config.yaml` or `config.toml` file.
    - Implement override capability using environment variables (e.g., `HNOTES_PORT`).
- **Acceptance Criteria**:
    - App can start with a custom port and data directory defined in a file.
    - Environment variables correctly override file-based settings.
- **Priority**: P1
- **Dependencies**: Goal 1

### [~] Goal 4: System Agnostic Path Handling
- **Tasks**:
    - Create a path utility module using `std::path::PathBuf` and `std::path::Path`.
    - Ensure all file system operations normalize separators for Windows (`\`) and Linux (`/`).
- **Acceptance Criteria**:
    - Unit tests verify that paths are correctly handled on both simulated OS environments.
    - No hard-coded `/` or `\` strings used in storage logic.
- **Status**: `sanitize_path` works correctly. `normalize_separators` exists but is **never called** from storage operations. **Missing**: cross-OS path tests, integration of `normalize_separators` into the call chain.
- **Priority**: P1
- **Dependencies**: Goal 1

### [x] Goal 5: Rootless Podman Compatibility
- **Tasks**:
    - Ensure the default port is set to a non-privileged range (e.g., 8080).
    - Implement a check to ensure the process is not running as root if possible.
    - Document the required volume mount permissions for the data directory.
- **Acceptance Criteria**:
    - App starts successfully in a rootless Podman container.
    - App can read/write to a mounted volume without permission errors.
- **Priority**: P1
- **Dependencies**: Goal 3
- **Note**: Container deployment (Containerfile, podman build/run) is **DEPRIORITIZED**. The backend will be developed and tested locally via `cargo run` on port 9080 first. Container deployment will be addressed once the backend is feature-complete and stable. See `goals/containerfile.md` for details.
