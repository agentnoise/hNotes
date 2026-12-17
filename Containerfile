# =============================================================================
# hnotes-backend Containerfile
# Multi-stage build for rootless Podman deployment
# =============================================================================

# --- Stage 1: Build ---
# Pin Rust version for reproducible builds (m4)
FROM docker.io/library/rust:1.92-bookworm AS builder

WORKDIR /usr/src/hnotes-backend

# Cache dependency builds by copying manifests first
COPY Cargo.toml Cargo.lock ./

# Create a dummy main.rs so we can build dependencies separately
RUN mkdir src && echo 'fn main() {}' > src/main.rs

# Build dependencies only (this layer gets cached)
# Clean up dummy binary artifacts to avoid cache contamination (M4)
RUN cargo build --release && \
    rm -rf src/ target/release/hnotes-backend* target/release/deps/hnotes_backend*

# Copy the actual source code
COPY src/ ./src/

# Force Cargo to detect source changes and rebuild (m5)
RUN find src/ -exec touch {} +

# Build the release binary
RUN cargo build --release

# --- Stage 2: Runtime ---
FROM docker.io/library/debian:bookworm-slim

# Declared in THIS stage: build args don't carry across FROM, so declaring it
# only in the builder left the label below empty. Pass the release version with
# --build-arg VERSION=X (compose does); "dev" marks an unversioned build.
ARG VERSION=dev

# OCI image labels (M1)
LABEL org.opencontainers.image.title="hnotes-backend" \
      org.opencontainers.image.description="WYSIWYG markdown notes backend" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.vendor="hnotes" \
      org.opencontainers.image.licenses="MIT"

# Install only ca-certificates (C1: libssl3 removed, C2: curl removed)
# Create non-root user with fixed UID/GID (C3)
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --system -g 1000 hnotes && \
    useradd --system -u 1000 -g 1000 --create-home --home-dir /home/hnotes hnotes

# Copy the binary from the builder stage
COPY --from=builder /usr/src/hnotes-backend/target/release/hnotes-backend /usr/local/bin/hnotes-backend

# Create data directory with proper ownership
RUN mkdir -p /home/hnotes/data && chown -R hnotes:hnotes /home/hnotes/data

# Set working directory
WORKDIR /home/hnotes

# Switch to non-root user
USER hnotes

# Environment defaults (can be overridden at runtime)
ENV HNOTES_PORT=9080
ENV HNOTES_DATA_DIR=/home/hnotes/data
ENV RUST_LOG=hnotes_backend=info

# Expose the non-privileged port
EXPOSE 9080

# IMPORTANT: Always mount this volume explicitly with -v.
# Anonymous volumes created by this directive will persist and consume disk. (M3)
VOLUME ["/home/hnotes/data"]

# Health check using built-in --health-check flag (C2: no curl dependency)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["hnotes-backend", "--health-check"]

# Run the binary
CMD ["hnotes-backend"]
