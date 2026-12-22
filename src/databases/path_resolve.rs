//! Path resolution for multi-source `dbquery` blocks.
//!
//! The `@from` directive accepts one or more entries; each is either a
//! literal database path or a glob (`Projects/*/Task`, `Projects/**/Task`,
//! `Projects/{ProjectA,ProjectB}/Task`). This module expands every entry
//! into a deduplicated, sorted list of workspace-relative database paths
//! (without the `.hnotesdb` extension — same convention the rest of the
//! database API uses).
//!
//! Containment: every returned path is guaranteed to be inside `root` —
//! glob walks skip dot-prefixed entries (so we never expose hidden state),
//! and literal paths are validated through the same path utility the
//! single-DB endpoint uses.
//!
//! Order: results are sorted alphabetically so query results are stable
//! across reruns regardless of filesystem traversal order.
use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::Path;

use globset::{Glob, GlobMatcher};

use crate::databases::HNOTESDB_EXT;
use crate::storage::path_util::PathUtil;

/// Does this pattern need globbing? `*`, `?`, `{` are the three globset
/// metacharacters users are likely to type. (`[` is too easy to type
/// accidentally as part of `[Name]` thinking — but `[Name]` is in SQL,
/// not in `@from` paths, so we keep `[` as a glob metacharacter too.)
pub fn is_glob(pattern: &str) -> bool {
    pattern.chars().any(|c| matches!(c, '*' | '?' | '{' | '['))
}

/// Expand `patterns` against `root`. Each pattern is either a literal path
/// or a glob; outputs are workspace-relative paths *without* the
/// `.hnotesdb` extension, deduped and sorted. Zero matches isn't an error
/// — the caller wants to report "no databases matched" rather than fail.
///
/// A glob walks the workspace once and matches every `.hnotesdb` file's
/// extensionless relative path against every glob in the input. Literal
/// entries are validated (path containment) and required to exist; if a
/// literal path doesn't resolve to a real `.hnotesdb` file, this returns
/// an error so the user knows their typo isn't silently dropped.
pub fn expand_patterns(root: &Path, patterns: &[String]) -> io::Result<Vec<String>> {
    let mut results: BTreeSet<String> = BTreeSet::new();
    let mut matchers: Vec<GlobMatcher> = Vec::new();
    let mut literals: Vec<&str> = Vec::new();

    for raw in patterns {
        let pat = raw.trim();
        if pat.is_empty() {
            continue;
        }
        // Tolerate the user including or omitting the .hnotesdb suffix.
        let pat_no_ext = pat.strip_suffix(HNOTESDB_EXT).unwrap_or(pat);
        if is_glob(pat_no_ext) {
            let glob = Glob::new(pat_no_ext).map_err(|e| {
                io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("Invalid glob '{}': {}", raw, e),
                )
            })?;
            matchers.push(glob.compile_matcher());
        } else {
            literals.push(pat_no_ext);
        }
    }

    // Resolve literals first. Each is validated (no `..`, no absolute, no
    // null byte) and must actually exist as a `.hnotesdb` file under root.
    for lit in &literals {
        let with_ext = format!("{}{}", lit, HNOTESDB_EXT);
        let resolved = PathUtil::sanitize_path(root, &with_ext)?;
        if !resolved.exists() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("Database not found: {}", lit),
            ));
        }
        results.insert((*lit).to_string());
    }

    // Walk the workspace once for every glob in the input.
    if !matchers.is_empty() {
        walk_collect(root, root, &matchers, &mut results)?;
    }

    Ok(results.into_iter().collect())
}

/// Recursively walk `current`, collecting `.hnotesdb` files whose
/// extensionless workspace-relative path matches any of `matchers`.
/// Skips dot-prefixed names (hidden directories and `.foo.md` overview
/// notes) — same convention as `walk_md_files`.
fn walk_collect(
    current: &Path,
    root: &Path,
    matchers: &[GlobMatcher],
    out: &mut BTreeSet<String>,
) -> io::Result<()> {
    let entries = match fs::read_dir(current) {
        Ok(e) => e,
        // A non-existent / unreadable subdir during glob expansion is not
        // fatal — just skip it. We've already vetted `root` upstream.
        Err(_) if current != root => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if let Some(name) = path.file_name() {
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
        }
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            // Don't follow symlinks — they could point outside the workspace.
            continue;
        }
        if file_type.is_dir() {
            walk_collect(&path, root, matchers, out)?;
            continue;
        }
        if path.extension().and_then(|s| s.to_str()) != Some(crate::databases::HNOTESDB_EXT_BARE) {
            continue;
        }
        let rel = match path.strip_prefix(root) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let rel_str = crate::storage::path_util::to_slash(rel);
        let without_ext = rel_str
            .strip_suffix(".hnotesdb")
            .unwrap_or(&rel_str)
            .to_string();
        if matchers.iter().any(|m| m.is_match(&without_ext)) {
            out.insert(without_ext);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn touch(root: &Path, rel: &str) {
        let p = root.join(rel);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&p, b"").unwrap();
    }

    fn setup() -> TempDir {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        touch(r, "Projects/ProjectA/Task.hnotesdb");
        touch(r, "Projects/ProjectB/Task.hnotesdb");
        touch(r, "Projects/ProjectC/Task.hnotesdb");
        touch(r, "Projects/ProjectA/Notes.hnotesdb");
        touch(r, "Projects/ProjectA/note.md");
        touch(r, "Other/Standalone.hnotesdb");
        touch(r, ".hidden/Secret.hnotesdb");
        dir
    }

    fn run(root: &Path, pats: &[&str]) -> Vec<String> {
        expand_patterns(root, &pats.iter().map(|s| s.to_string()).collect::<Vec<_>>()).unwrap()
    }

    #[test]
    fn glob_star_one_segment() {
        let dir = setup();
        let out = run(dir.path(), &["Projects/*/Task"]);
        assert_eq!(
            out,
            vec![
                "Projects/ProjectA/Task".to_string(),
                "Projects/ProjectB/Task".to_string(),
                "Projects/ProjectC/Task".to_string(),
            ]
        );
    }

    #[test]
    fn glob_double_star_any_depth() {
        let dir = setup();
        let out = run(dir.path(), &["**/Task"]);
        assert_eq!(out.len(), 3);
        assert!(out.iter().all(|p| p.ends_with("/Task")));
    }

    #[test]
    fn brace_expansion() {
        let dir = setup();
        let out = run(dir.path(), &["Projects/{ProjectA,ProjectC}/Task"]);
        assert_eq!(
            out,
            vec![
                "Projects/ProjectA/Task".to_string(),
                "Projects/ProjectC/Task".to_string(),
            ]
        );
    }

    #[test]
    fn literal_paths_pass_through() {
        let dir = setup();
        let out = run(dir.path(), &["Projects/ProjectA/Task", "Other/Standalone"]);
        assert_eq!(
            out,
            vec![
                "Other/Standalone".to_string(),
                "Projects/ProjectA/Task".to_string(),
            ]
        );
    }

    #[test]
    fn literal_with_explicit_extension_is_accepted() {
        let dir = setup();
        let out = run(dir.path(), &["Projects/ProjectA/Task.hnotesdb"]);
        assert_eq!(out, vec!["Projects/ProjectA/Task".to_string()]);
    }

    #[test]
    fn literal_path_must_exist() {
        let dir = setup();
        let err = expand_patterns(dir.path(), &["Projects/Ghost/Task".to_string()]).unwrap_err();
        assert!(format!("{}", err).contains("not found"));
    }

    #[test]
    fn dot_directories_are_skipped() {
        let dir = setup();
        let out = run(dir.path(), &["**/*"]);
        // .hidden/Secret.hnotesdb must NOT appear.
        assert!(out.iter().all(|p| !p.starts_with(".hidden")));
    }

    #[test]
    fn non_hnotesdb_files_filtered_out() {
        let dir = setup();
        let out = run(dir.path(), &["Projects/ProjectA/*"]);
        // note.md is NOT in the result; only the two .hnotesdb files are.
        assert_eq!(out.len(), 2);
        assert!(out.contains(&"Projects/ProjectA/Task".to_string()));
        assert!(out.contains(&"Projects/ProjectA/Notes".to_string()));
    }

    #[test]
    fn zero_matches_is_not_an_error() {
        let dir = setup();
        let out = run(dir.path(), &["NoSuchFolder/*/Task"]);
        assert!(out.is_empty());
    }

    #[test]
    fn results_are_deduped_across_patterns() {
        let dir = setup();
        let out = run(
            dir.path(),
            &["Projects/*/Task", "Projects/ProjectA/Task"],
        );
        // ProjectA/Task only appears once even though both patterns match it.
        let a_count = out
            .iter()
            .filter(|p| *p == "Projects/ProjectA/Task")
            .count();
        assert_eq!(a_count, 1);
    }

    #[test]
    fn results_are_sorted() {
        let dir = setup();
        let out = run(dir.path(), &["**/Task"]);
        let mut sorted = out.clone();
        sorted.sort();
        assert_eq!(out, sorted);
    }

    #[test]
    fn rejects_path_traversal_in_literal() {
        let dir = setup();
        let err = expand_patterns(dir.path(), &["../escape".to_string()]).unwrap_err();
        // The sanitize_path layer rejects this; the exact wording is its
        // business, we just verify the request failed.
        let _ = err;
    }

    #[test]
    fn invalid_glob_returns_error() {
        let dir = setup();
        let err = expand_patterns(dir.path(), &["Projects/[unclosed".to_string()]).unwrap_err();
        assert!(format!("{}", err).contains("Invalid glob"));
    }
}
