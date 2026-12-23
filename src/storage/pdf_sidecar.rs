//! §55 where a PDF's annotations live, and moving them with the PDF.
//!
//! The sidecar's name comes from the PDF's path, so a rename or move (of the
//! PDF or a folder above it) has to rename the sidecar too.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::helpers::atomic_write_json;
use super::path_util::{canonicalize, to_slash};
use super::types::PDF_EXT;

/// `<root>/.hnotes/pdf-annotations/<pdf path with `/`→`--`>.json`.
pub fn sidecar_path(root: &Path, pdf_rel: &str) -> PathBuf {
    let flat = pdf_rel.trim_start_matches('/').replace('/', "--");
    root.join(".hnotes").join("pdf-annotations").join(format!("{flat}.json"))
}

fn is_pdf(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case(PDF_EXT))
}

/// After `old` became `new` (a file or a folder), move the annotations of the
/// PDFs in it. Best effort: the move itself already happened.
pub(super) fn follow_move(root: &Path, old: &Path, new: &Path) {
    if !root.join(".hnotes").join("pdf-annotations").is_dir() {
        return;
    }
    let mut pdfs = Vec::new();
    collect_pdfs(new, &mut pdfs);
    let base = canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    for pdf in pdfs {
        // `new` itself gives an empty suffix, which must not add a separator.
        let old_pdf = match pdf.strip_prefix(new) {
            Ok(rest) if !rest.as_os_str().is_empty() => old.join(rest),
            _ => old.to_path_buf(),
        };
        let (Ok(old_rel), Ok(new_rel)) = (old_pdf.strip_prefix(&base), pdf.strip_prefix(&base)) else {
            continue;
        };
        if let Err(e) = move_one(root, &to_slash(old_rel), &to_slash(new_rel)) {
            tracing::warn!(path = %pdf.display(), error = %e, "Failed to move a PDF's annotations");
        }
    }
}

fn collect_pdfs(path: &Path, out: &mut Vec<PathBuf>) {
    if !path.is_dir() {
        if is_pdf(path) {
            out.push(path.to_path_buf());
        }
        return;
    }
    let Ok(entries) = fs::read_dir(path) else { return };
    for e in entries.flatten() {
        // `file_type` doesn't follow links, so a link can't loop.
        if e.file_type().is_ok_and(|t| !t.is_symlink()) {
            collect_pdfs(&e.path(), out);
        }
    }
}

fn move_one(root: &Path, old_rel: &str, new_rel: &str) -> io::Result<()> {
    let (from, to) = (sidecar_path(root, old_rel), sidecar_path(root, new_rel));
    if from == to || !from.exists() {
        return Ok(());
    }
    if to.exists() {
        // Left by another PDF that had this name (now in the trash, say).
        fs::rename(&to, to.with_extension("json.bak"))?;
    }
    let mut doc: serde_json::Value = serde_json::from_slice(&fs::read(&from)?)?;
    doc["pdf_path"] = serde_json::json!(new_rel);
    atomic_write_json(&to, &doc)?;
    fs::remove_file(&from)
}
