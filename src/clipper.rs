//! §83 Web clipper (in core; formerly the `web-clipper` plugin).
//!
//! The browser extension converts a page to Markdown and posts it to
//! `POST /api/v1/clip`. This module turns that request into a note path and
//! text, using the workspace's clipper settings (the `web-clipper` workspace
//! config doc, edited in Settings → Web Clipper). Writing the note is the
//! API handler's job (`api::clip`), through the normal note API.

use chrono::{DateTime, NaiveDate};
use serde::Deserialize;
use serde_json::Value;

/// Workspace config doc name: `<root>/.hnotes/config/web-clipper.json`.
pub const CONFIG_NAME: &str = "web-clipper";

/// Default filename template.
pub const DEFAULT_TEMPLATE: &str = "{date}-{slug}";

/// The workspace's clipper settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipSettings {
    /// Folder clips go to when the extension names none ('' = workspace root).
    pub folder: String,
    /// Tokens: `{date}`, `{datetime}`, `{slug}`, `{domain}`.
    pub filename_template: String,
    /// Tags added to every clip.
    pub default_tags: Vec<String>,
    pub add_url: bool,
    pub add_clipped_at: bool,
    pub quote_selection: bool,
}

impl Default for ClipSettings {
    fn default() -> Self {
        Self {
            folder: String::new(),
            filename_template: DEFAULT_TEMPLATE.to_string(),
            default_tags: Vec::new(),
            add_url: true,
            add_clipped_at: true,
            quote_selection: true,
        }
    }
}

impl ClipSettings {
    /// Read the `web-clipper` config doc (written by the frontend's
    /// `clipperPrefs` store). Missing or malformed fields fall back to the
    /// defaults.
    pub fn from_doc(doc: &Value) -> Self {
        let d = Self::default();
        let s = |k: &str| doc.get(k).and_then(Value::as_str).map(str::trim);
        let b = |k: &str, def: bool| doc.get(k).and_then(Value::as_bool).unwrap_or(def);
        Self {
            folder: s("folder").map(clean_folder).unwrap_or(d.folder),
            filename_template: s("filenameTemplate").filter(|t| !t.is_empty()).unwrap_or(DEFAULT_TEMPLATE).to_string(),
            default_tags: match doc.get("defaultTags") {
                Some(Value::Array(a)) => dedupe(a.iter().filter_map(Value::as_str)),
                Some(Value::String(csv)) => dedupe(csv.split(',')),
                _ => d.default_tags,
            },
            add_url: b("addUrl", d.add_url),
            add_clipped_at: b("addClippedAt", d.add_clipped_at),
            quote_selection: b("quoteSelection", d.quote_selection),
        }
    }

    /// The settings the web-clipper plugin kept in the workspace's
    /// `plugins.json` (string values, snake_case keys). Used until the
    /// workspace saves its own clipper settings.
    pub fn from_plugin_settings(settings: &std::collections::BTreeMap<String, String>) -> Self {
        let d = Self::default();
        let s = |k: &str| settings.get(k).map(|v| v.trim());
        let b = |k: &str, def: bool| s(k).map_or(def, |v| v == "true");
        Self {
            folder: d.folder,
            filename_template: s("filename_template")
                .filter(|t| !t.is_empty())
                .map(|t| t.strip_suffix(".md").unwrap_or(t).to_string())
                .unwrap_or(d.filename_template),
            default_tags: s("default_tags").map(|csv| dedupe(csv.split(','))).unwrap_or_default(),
            add_url: b("add_url_to_frontmatter", d.add_url),
            add_clipped_at: b("add_clipped_at_to_frontmatter", d.add_clipped_at),
            quote_selection: b("add_selection_as_quote", d.quote_selection),
        }
    }
}

impl ClipSettings {
    /// The `web-clipper` config doc for these settings (what
    /// [`ClipSettings::from_doc`] reads).
    pub fn to_doc(&self) -> Value {
        serde_json::json!({
            "folder": self.folder,
            "filenameTemplate": self.filename_template,
            "defaultTags": self.default_tags,
            "addUrl": self.add_url,
            "addClippedAt": self.add_clipped_at,
            "quoteSelection": self.quote_selection,
        })
    }
}

/// Once per workspace: when the web-clipper plugin saved settings there and
/// the workspace has no clipper settings yet, write them as its clipper
/// settings. True when it wrote them.
pub fn migrate_plugin_settings(root: &std::path::Path) -> bool {
    use crate::storage::workspace_config;
    if !matches!(workspace_config::read(root, CONFIG_NAME), Ok(None)) {
        return false;
    }
    let old = crate::plugins::workspace::settings(root, "web-clipper");
    if old.is_empty() {
        return false;
    }
    let doc = ClipSettings::from_plugin_settings(&old).to_doc();
    match workspace_config::write(root, CONFIG_NAME, &doc) {
        Ok(()) => true,
        Err(e) => {
            tracing::warn!(root = %root.display(), error = %e, "couldn't move the web clipper settings");
            false
        }
    }
}

/// The request body from the extension. Older extension builds also send a
/// `settings` object; it is ignored (the workspace's settings apply).
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ClipRequest {
    pub title: String,
    pub url: String,
    pub markdown: String,
    pub selection: Option<String>,
    /// ISO-8601, from the browser. Empty = now.
    pub clipped_at: String,
    pub tags: Vec<String>,
    /// The extension's subfolder (Options → Subfolder). Overrides the
    /// workspace's clipper folder when set.
    pub workspace: String,
}

/// A note to write: its workspace-relative path (without a numbered suffix)
/// and its text.
#[derive(Debug, PartialEq, Eq)]
pub struct ClipNote {
    pub folder: String,
    pub stem: String,
    pub content: String,
}

impl ClipNote {
    /// The path for attempt `n` (1 = the plain name, then `-2`, `-3`, …).
    pub fn path(&self, n: u32) -> String {
        let name = if n <= 1 { format!("{}.md", self.stem) } else { format!("{}-{}.md", self.stem, n) };
        if self.folder.is_empty() {
            name
        } else {
            format!("{}/{}", self.folder, name)
        }
    }
}

/// Turn a clip request into a note. Errors are messages for the user.
pub fn build(req: &ClipRequest, settings: &ClipSettings, now: DateTime<chrono::Utc>) -> Result<ClipNote, String> {
    if req.title.trim().is_empty() {
        return Err("title is required".into());
    }
    if req.markdown.trim().is_empty() {
        return Err("markdown is required".into());
    }
    let clipped_at = if req.clipped_at.trim().is_empty() {
        now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
    } else {
        req.clipped_at.trim().to_string()
    };
    let folder = if req.workspace.trim().is_empty() { settings.folder.clone() } else { clean_folder(&req.workspace) };
    if folder.split('/').any(|s| s.starts_with('.') || s.is_empty()) && !folder.is_empty() {
        return Err(format!("'{folder}' isn't a folder you can clip into"));
    }
    let stem = render_filename(&settings.filename_template, &req.title, &req.url, &clipped_at, now.date_naive());
    if stem.is_empty() {
        return Err("the filename template produced an empty name".into());
    }
    let tags = dedupe(settings.default_tags.iter().map(String::as_str).chain(req.tags.iter().map(String::as_str)));
    Ok(ClipNote { folder, stem, content: build_body(req, settings, &clipped_at, &tags) })
}

fn clean_folder(s: &str) -> String {
    s.trim().trim_matches('/').split('/').map(str::trim).filter(|p| !p.is_empty()).collect::<Vec<_>>().join("/")
}

/// Trimmed, non-empty, first occurrence kept.
fn dedupe<'a>(items: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in items.map(str::trim).filter(|t| !t.is_empty()) {
        if !out.iter().any(|o| o == t) {
            out.push(t.to_string());
        }
    }
    out
}

/// Lowercase ASCII letters and digits joined by `-`, at most 80 characters;
/// `clip` when nothing is left.
fn slugify(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(80);
    let out = out.trim_end_matches('-').to_string();
    if out.is_empty() {
        "clip".into()
    } else {
        out
    }
}

fn domain_from_url(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default()
}

/// `YYYY-MM-DD` of the clip (the browser's date when it sent one).
fn clip_date(clipped_at: &str, today: NaiveDate) -> String {
    clipped_at
        .get(0..10)
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .unwrap_or(today)
        .format("%Y-%m-%d")
        .to_string()
}

/// Fill in the template. Unknown tokens stay as written; characters that
/// don't belong in a file name (`/ \ : * ? " < > |`) become `-`, and a
/// trailing `.md` is dropped (it's added back).
fn render_filename(template: &str, title: &str, url: &str, clipped_at: &str, today: NaiveDate) -> String {
    let mut out = String::new();
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('}') {
            Some(end) => {
                let token = &after[..end];
                match token {
                    "date" => out.push_str(&clip_date(clipped_at, today)),
                    "datetime" => out.push_str(clipped_at),
                    "slug" => out.push_str(&slugify(title)),
                    "domain" => out.push_str(&domain_from_url(url)),
                    _ => {
                        out.push('{');
                        out.push_str(token);
                        out.push('}');
                    }
                }
                rest = &after[end + 1..];
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    let name: String = out
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '-' } else { c })
        .collect();
    let name = name.trim();
    let name = name.strip_suffix(".md").unwrap_or(name);
    name.trim_matches(|c: char| c == '.' || c.is_whitespace()).to_string()
}

/// YAML string (JSON strings are valid YAML).
fn yaml(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

fn build_body(req: &ClipRequest, settings: &ClipSettings, clipped_at: &str, tags: &[String]) -> String {
    let mut fm: Vec<String> = Vec::new();
    if settings.add_url && !req.url.trim().is_empty() {
        fm.push(format!("url: {}", yaml(req.url.trim())));
    }
    if settings.add_clipped_at {
        fm.push(format!("clipped_at: {}", yaml(clipped_at)));
    }
    if !tags.is_empty() {
        fm.push(format!("tags: [{}]", tags.iter().map(|t| yaml(t)).collect::<Vec<_>>().join(", ")));
    }
    let mut out = String::new();
    if !fm.is_empty() {
        out.push_str(&format!("---\n{}\n---\n\n", fm.join("\n")));
    }
    if settings.quote_selection {
        if let Some(sel) = req.selection.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            for line in sel.lines() {
                out.push_str(if line.trim().is_empty() { ">" } else { "> " });
                out.push_str(line.trim_end());
                out.push('\n');
            }
            out.push('\n');
        }
    }
    out.push_str(req.markdown.trim_end());
    out.push('\n');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn now() -> DateTime<chrono::Utc> {
        "2026-12-19T10:00:00Z".parse().unwrap()
    }

    fn req() -> ClipRequest {
        ClipRequest {
            title: "Hello, World: A Story!".into(),
            url: "https://example.com/a/b?c=1".into(),
            markdown: "Body text\n".into(),
            clipped_at: "2026-06-20T15:30:00Z".into(),
            ..Default::default()
        }
    }

    #[test]
    fn default_note() {
        let n = build(&req(), &ClipSettings::default(), now()).unwrap();
        assert_eq!(n.path(1), "2026-06-20-hello-world-a-story.md");
        assert_eq!(n.path(3), "2026-06-20-hello-world-a-story-3.md");
        assert_eq!(
            n.content,
            "---\nurl: \"https://example.com/a/b?c=1\"\nclipped_at: \"2026-06-20T15:30:00Z\"\n---\n\nBody text\n"
        );
    }

    #[test]
    fn folders_tags_and_quote() {
        let s = ClipSettings {
            folder: "Clippings".into(),
            default_tags: vec!["web".into()],
            add_url: false,
            add_clipped_at: false,
            ..Default::default()
        };
        let mut r = req();
        r.tags = vec!["web".into(), " read later ".into(), "".into()];
        r.selection = Some("line one\n\nline two".into());
        let n = build(&r, &s, now()).unwrap();
        assert_eq!(n.folder, "Clippings");
        assert_eq!(n.content, "---\ntags: [\"web\", \"read later\"]\n---\n\n> line one\n>\n> line two\n\nBody text\n");

        r.workspace = " /Research/AI/ ".into();
        assert_eq!(build(&r, &s, now()).unwrap().path(1), "Research/AI/2026-06-20-hello-world-a-story.md");
        r.workspace = ".hnotes".into();
        assert!(build(&r, &s, now()).is_err());
    }

    #[test]
    fn templates() {
        let d = now().date_naive();
        let t = |tpl: &str| render_filename(tpl, "Café — Notes", "https://news.site.org/x", "2026-06-20T15:30:00Z", d);
        assert_eq!(t("{date}-{slug}"), "2026-06-20-caf-notes");
        assert_eq!(t("{domain}/{slug}.md"), "news.site.org-caf-notes");
        assert_eq!(t("{datetime}"), "2026-06-20T15-30-00Z");
        assert_eq!(t("{nope} {slug"), "{nope} {slug");
        assert_eq!(render_filename("{date}", "x", "", "garbage", d), "2026-12-19");
        assert_eq!(slugify("!!!"), "clip");
    }

    #[test]
    fn required_fields_and_empty_names() {
        let mut r = req();
        r.title = " ".into();
        assert!(build(&r, &ClipSettings::default(), now()).unwrap_err().contains("title"));
        let mut r = req();
        r.markdown = "".into();
        assert!(build(&r, &ClipSettings::default(), now()).unwrap_err().contains("markdown"));
        let s = ClipSettings { filename_template: ".md".into(), ..Default::default() };
        assert!(build(&req(), &s, now()).unwrap_err().contains("empty"));
        let mut r = req();
        r.clipped_at = String::new();
        assert!(build(&r, &ClipSettings::default(), now()).unwrap().content.contains("2026-12-19T10:00:00Z"));
    }

    #[test]
    fn settings_from_docs() {
        let s = ClipSettings::from_doc(&json!({
            "folder": "/Clippings/", "filenameTemplate": "", "defaultTags": ["a", "a", " b "], "addUrl": false
        }));
        assert_eq!(s.folder, "Clippings");
        assert_eq!(s.filename_template, DEFAULT_TEMPLATE);
        assert_eq!(s.default_tags, vec!["a", "b"]);
        assert!(!s.add_url && s.add_clipped_at && s.quote_selection);
        assert_eq!(ClipSettings::from_doc(&json!("junk")), ClipSettings::default());

        let p: std::collections::BTreeMap<String, String> = [
            ("filename_template", "{domain}-{slug}.md"),
            ("default_tags", "x, y"),
            ("add_selection_as_quote", "false"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let s = ClipSettings::from_plugin_settings(&p);
        assert_eq!(s.filename_template, "{domain}-{slug}");
        assert_eq!(s.default_tags, vec!["x", "y"]);
        assert!(!s.quote_selection && s.add_url);
        assert_eq!(ClipSettings::from_doc(&s.to_doc()), s);
    }

    #[test]
    fn plugin_settings_move_once() {
        let ws = tempfile::tempdir().unwrap();
        assert!(!migrate_plugin_settings(ws.path()), "nothing to move");
        std::fs::create_dir_all(ws.path().join(".hnotes/config")).unwrap();
        std::fs::write(
            ws.path().join(".hnotes/config/plugins.json"),
            r#"{"web-clipper":{"enabled":true,"settings":{"default_tags":"web"}}}"#,
        )
        .unwrap();
        assert!(migrate_plugin_settings(ws.path()));
        let doc = crate::storage::workspace_config::read(ws.path(), CONFIG_NAME).unwrap().unwrap();
        assert_eq!(doc["defaultTags"], json!(["web"]));
        assert!(!migrate_plugin_settings(ws.path()), "only once");
    }
}
