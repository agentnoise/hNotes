//! §55 Phase 2 — persistence for PDF annotations.
//!
//! Annotations are *original user data* stored in a JSON sidecar per PDF, never
//! in the PDF bytes. For `<root>/research/paper.pdf` the sidecar lives at
//! `<root>/.hnotes/pdf-annotations/research--paper.pdf.json` (path separators
//! flattened to `--`). The frontend owns the annotation object schema; the
//! backend stores the array opaquely so the schema can evolve without backend
//! changes.
//!
//! - `GET  /api/v1/pdf-annotations?root=&pdf=<path>` — read (empty doc if none).
//! - `PUT  /api/v1/pdf-annotations?root=&pdf=<path>` — replace the whole doc.

use std::path::{Path, PathBuf};

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::AppError;
use super::helpers::{resolve_effective_root, validate_path};
use super::state::AppState;
use crate::storage::helpers::atomic_write_json;
use crate::storage::PathUtil;

const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Deserialize)]
pub struct PdfQuery {
    pub root: Option<String>,
    /// Workspace-relative path to the `.pdf` these annotations belong to.
    pub pdf: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PdfAnnotationsDoc {
    #[serde(default = "default_schema")]
    pub schema_version: u32,
    #[serde(default)]
    pub pdf_path: String,
    /// Opaque annotation objects — the frontend owns their shape.
    #[serde(default)]
    pub annotations: Vec<Value>,
}

fn default_schema() -> u32 {
    SCHEMA_VERSION
}

/// `<root>/.hnotes/pdf-annotations/<pdf path with `/`→`--`>.json`.
fn sidecar_path(root: &Path, pdf_rel: &str) -> PathBuf {
    let flat = pdf_rel.trim_start_matches('/').replace('/', "--");
    root.join(".hnotes")
        .join("pdf-annotations")
        .join(format!("{}.json", flat))
}

/// Validate the pdf path (traversal-safe + within root) and resolve the sidecar.
fn resolve(state: &AppState, q: &PdfQuery) -> Result<PathBuf, AppError> {
    validate_path(&q.pdf)?;
    if !q.pdf.to_lowercase().ends_with(".pdf") {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a pdf path"),
            "pdf must be a .pdf path".to_string(),
        ));
    }
    let root = resolve_effective_root(&state.storage.root_dir, &q.root)?;
    // Defense-in-depth: ensure the pdf path resolves inside the workspace root
    // before we derive the sidecar path from it.
    PathUtil::sanitize_path(&root, &q.pdf)
        .map_err(|e| AppError::user(e, "Invalid pdf path".to_string()))?;
    Ok(sidecar_path(&root, &q.pdf))
}

/// GET — returns the stored doc, or an empty one when no sidecar exists yet.
/// Never errors on a missing/corrupt sidecar (treats it as empty).
pub async fn get_annotations(
    State(state): State<AppState>,
    Query(q): Query<PdfQuery>,
) -> Result<Json<PdfAnnotationsDoc>, AppError> {
    let sidecar = resolve(&state, &q)?;
    let pdf_path = q.pdf.clone();
    let doc = super::blocking(move || -> std::io::Result<PdfAnnotationsDoc> {
        if !sidecar.exists() {
            return Ok(PdfAnnotationsDoc {
                schema_version: SCHEMA_VERSION,
                pdf_path,
                annotations: Vec::new(),
            });
        }
        let bytes = std::fs::read(&sidecar)?;
        Ok(serde_json::from_slice::<PdfAnnotationsDoc>(&bytes).unwrap_or(PdfAnnotationsDoc {
            schema_version: SCHEMA_VERSION,
            pdf_path,
            annotations: Vec::new(),
        }))
    })
    .await??;
    Ok(Json(doc))
}

/// PUT — replaces the whole doc. An empty `annotations` array is valid (and
/// leaves an empty sidecar rather than deleting it — cheap and simple).
pub async fn put_annotations(
    State(state): State<AppState>,
    Query(q): Query<PdfQuery>,
    Json(body): Json<PdfAnnotationsDoc>,
) -> Result<StatusCode, AppError> {
    let sidecar = resolve(&state, &q)?;
    let doc = PdfAnnotationsDoc {
        schema_version: SCHEMA_VERSION,
        pdf_path: q.pdf.clone(),
        annotations: body.annotations,
    };
    super::blocking(move || -> std::io::Result<()> {
        if let Some(parent) = sidecar.parent() {
            std::fs::create_dir_all(parent)?;
        }
        atomic_write_json(&sidecar, &doc)
    })
    .await??;
    Ok(StatusCode::NO_CONTENT)
}
