//! Plugin store checks: `hnotes-backend check-plugin <zip>`.
//!
//! Runs the same install hnotes does (manifest rules, declared views and WASM
//! present, the module loads against host interface 1) into a throwaway
//! folder, then compares the host functions the WASM imports with the
//! permissions its manifest asks for. The report is for a store reviewer:
//! errors mean hnotes would refuse the plugin; warnings are things to look at
//! (a permission asked for but never used, a host function used without the
//! permission it needs, which would fail at run time).

use std::collections::BTreeSet;

use serde::Serialize;

use super::host_v1;
use super::manifest::{PluginManifest, PluginPermission};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Error,
    Warning,
}

#[derive(Debug, Clone, Serialize)]
pub struct Finding {
    pub level: Level,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct CheckReport {
    pub id: String,
    pub name: String,
    pub version: String,
    pub permissions: Vec<String>,
    /// Host functions the WASM imports (module `hnotes_v1`).
    pub host_functions: Vec<String>,
    /// Files in the zip with their (uncompressed) sizes.
    pub files: Vec<(String, u64)>,
    pub findings: Vec<Finding>,
}

impl CheckReport {
    pub fn passed(&self) -> bool {
        !self.findings.iter().any(|f| f.level == Level::Error)
    }

    fn error(&mut self, message: impl Into<String>) {
        self.findings.push(Finding { level: Level::Error, message: message.into() });
    }

    fn warn(&mut self, message: impl Into<String>) {
        self.findings.push(Finding { level: Level::Warning, message: message.into() });
    }

    /// The report as text for a terminal or a pull request comment.
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        if !self.id.is_empty() {
            out.push_str(&format!("{} ({}) {}\n", self.name, self.id, self.version));
        }
        let list = |v: &[String]| if v.is_empty() { "none".to_string() } else { v.join(", ") };
        out.push_str(&format!("permissions: {}\n", list(&self.permissions)));
        out.push_str(&format!("host functions: {}\n", list(&self.host_functions)));
        if !self.files.is_empty() {
            out.push_str("files:\n");
            for (name, size) in &self.files {
                out.push_str(&format!("  {name} ({size} bytes)\n"));
            }
        }
        for f in &self.findings {
            let tag = match f.level {
                Level::Error => "error",
                Level::Warning => "warning",
            };
            out.push_str(&format!("{tag}: {}\n", f.message));
        }
        out.push_str(if self.passed() { "result: passed\n" } else { "result: FAILED\n" });
        out
    }
}

fn perm_name(p: &PluginPermission) -> String {
    serde_json::to_value(p)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_else(|| format!("{p:?}"))
}

/// The permissions that let a plugin use `function` (any one of them).
/// Empty: the function needs none.
fn needs(function: &str) -> &'static [PluginPermission] {
    use PluginPermission::*;
    match function {
        "file_read" | "file_list" | "file_read_range" | "file_stat" => {
            &[ReadFiles, ReadNotes, PluginStorage, WriteFiles, WriteNotes]
        }
        "file_write" | "file_delete" | "file_swap" => &[WriteFiles, WriteNotes, PluginStorage],
        "db_schema" | "db_query" => &[ReadDatabases, WriteDatabases],
        "db_create" | "db_insert" | "db_update" => &[WriteDatabases],
        "query" => &[Query],
        "http_fetch" => &[HttpFetch],
        "ai_complete" => &[UseAi],
        _ => &[],
    }
}

/// Host functions a permission is for. `None`: it isn't tied to an import
/// (events arrive as calls).
fn used_by(p: &PluginPermission) -> Option<&'static [&'static str]> {
    use PluginPermission::*;
    const READ: &[&str] = &["file_read", "file_list", "file_read_range", "file_stat"];
    const FILES: &[&str] =
        &["file_read", "file_list", "file_read_range", "file_stat", "file_write", "file_delete", "file_swap"];
    Some(match p {
        ReadNotes | ReadFiles => READ,
        WriteNotes | WriteFiles | PluginStorage => FILES,
        ReadDatabases => &["db_schema", "db_query"],
        WriteDatabases => &["db_create", "db_insert", "db_update"],
        HttpFetch | LocalHttpFetch => &["http_fetch"],
        UseAi => &["ai_complete"],
        Query => &["query"],
        SubscribeEvents => return None,
    })
}

fn list_files(zip_bytes: &[u8]) -> Result<Vec<(String, u64)>, String> {
    let mut archive =
        zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).map_err(|e| format!("not a zip: {e}"))?;
    let mut files = Vec::new();
    for i in 0..archive.len() {
        let f = archive.by_index(i).map_err(|e| format!("zip read error: {e}"))?;
        if !f.is_dir() {
            files.push((f.name().to_string(), f.size()));
        }
    }
    files.sort();
    Ok(files)
}

fn wasm_imports(wasm: &[u8]) -> Result<BTreeSet<String>, String> {
    let engine = wasmtime::Engine::default();
    let module = wasmtime::Module::from_binary(&engine, wasm).map_err(|e| format!("its WASM doesn't load ({e})"))?;
    Ok(module
        .imports()
        .filter(|i| i.module() == host_v1::IMPORT_MODULE)
        .map(|i| i.name().to_string())
        .collect())
}

fn compare_permissions(report: &mut CheckReport, manifest: &PluginManifest, imports: &BTreeSet<String>) {
    for f in imports {
        let any = needs(f);
        if !any.is_empty() && !any.iter().any(|p| manifest.permissions.contains(p)) {
            let names: Vec<String> = any.iter().map(perm_name).collect();
            report.warn(format!(
                "it calls {f} without a permission that allows it ({}): those calls will fail",
                names.join(" or ")
            ));
        }
    }
    for p in &manifest.permissions {
        if let Some(funcs) = used_by(p) {
            if !funcs.iter().any(|f| imports.contains(*f)) {
                report.warn(format!("it asks for {} but never calls {}", perm_name(p), funcs.join(", ")));
            }
        }
    }
    if manifest.permissions.contains(&PluginPermission::SubscribeEvents) && manifest.server.is_none() {
        report.warn("it asks for subscribe_events but has no server part to receive them");
    }
}

/// A folder under the system temp dir, removed when dropped.
struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new() -> std::io::Result<Self> {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("hnotes-check-{}-{nanos}", std::process::id()));
        std::fs::create_dir(&dir)?;
        Ok(Self(dir))
    }

    fn path(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Check a plugin zip as a store submission. Never writes outside a
/// temporary folder.
pub fn check_package(zip_bytes: &[u8]) -> CheckReport {
    let mut report = CheckReport::default();
    match list_files(zip_bytes) {
        Ok(files) => report.files = files,
        Err(e) => {
            report.error(e);
            return report;
        }
    }
    let tmp = match TempDir::new() {
        Ok(t) => t,
        Err(e) => {
            report.error(format!("couldn't make a temporary folder: {e}"));
            return report;
        }
    };
    let installed = match super::storage::install_or_replace_plugin(tmp.path(), zip_bytes).map(|(p, _)| p) {
        Ok(p) => p,
        Err(e) => {
            report.error(format!("hnotes would refuse it: {e}"));
            return report;
        }
    };
    let m = &installed.manifest;
    report.id = m.id.clone();
    report.name = m.name.clone();
    report.version = m.version.clone();
    report.permissions = m.permissions.iter().map(perm_name).collect();

    let imports = match super::storage::get_plugin_wasm_bytes(tmp.path(), &m.id) {
        Ok(wasm) => match wasm_imports(&wasm) {
            Ok(i) => i,
            Err(e) => {
                report.error(e);
                return report;
            }
        },
        // No server part: nothing is imported.
        Err(_) if m.server.is_none() => BTreeSet::new(),
        Err(e) => {
            report.error(format!("couldn't read its WASM: {e}"));
            return report;
        }
    };
    report.host_functions = imports.iter().cloned().collect();
    compare_permissions(&mut report, m, &imports);
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default();
            for (name, data) in files {
                z.start_file(*name, opts).unwrap();
                z.write_all(data).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    fn manifest(perms: &str) -> String {
        format!(
            r#"{{"id":"checked","name":"Checked","version":"1.0.0","permissions":{perms},
               "server":{{"wasm":"server/index.wasm","interface":1,"endpoints":["file"]}}}}"#
        )
    }

    #[test]
    fn a_good_plugin_passes_and_lists_what_it_calls() {
        let wasm = include_bytes!("../../test-plugin/server/index.wasm");
        let z = zip(&[("manifest.json", manifest(r#"["read_notes"]"#).as_bytes()), ("server/index.wasm", wasm)]);
        let r = check_package(&z);
        assert!(r.passed(), "{}", r.to_text());
        assert_eq!((r.id.as_str(), r.version.as_str()), ("checked", "1.0.0"));
        assert!(r.host_functions.iter().any(|f| f == "file_read"), "{:?}", r.host_functions);
        assert_eq!(r.files.len(), 2);
    }

    #[test]
    fn a_missing_permission_and_an_unused_one_are_warned_about() {
        let wasm = include_bytes!("../../test-plugin/server/index.wasm");
        let z = zip(&[("manifest.json", manifest(r#"["use_ai"]"#).as_bytes()), ("server/index.wasm", wasm)]);
        let r = check_package(&z);
        let text = r.to_text();
        if !r.host_functions.iter().any(|f| f == "ai_complete") {
            assert!(text.contains("asks for use_ai but never calls ai_complete"), "{text}");
        }
        assert!(text.contains("calls file_read without a permission"), "{text}");
        assert!(r.passed(), "warnings don't fail the check");
    }

    #[test]
    fn what_hnotes_refuses_fails() {
        let z = zip(&[("manifest.json", manifest("[]").as_bytes())]);
        let r = check_package(&z);
        assert!(!r.passed());
        assert!(r.to_text().contains("hnotes would refuse it"), "{}", r.to_text());
        assert!(!check_package(b"not a zip").passed());
    }
}
