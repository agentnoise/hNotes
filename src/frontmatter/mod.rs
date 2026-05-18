/// Frontmatter parsing module for extracting structured metadata from note content.
///
/// Notes can contain YAML frontmatter delimited by `---` at the top of the file.
/// This module parses the frontmatter and extracts specific fields like `banner`
/// and `tags`, and offers mutation helpers used by AI tools that need to edit
/// frontmatter without disturbing the body or unrelated keys.
use serde::Deserialize;
use std::collections::HashMap;

/// Parsed frontmatter fields from a note's YAML header.
#[derive(Debug, Default)]
pub struct Frontmatter {
    /// The `banner` field value, if present. A relative path to an image file.
    pub banner: Option<String>,
    /// The `tags` field value, if present. A list of tag strings from the frontmatter.
    pub tags: Option<Vec<String>>,
}

/// Intermediate struct for deserializing the full frontmatter YAML.
/// We only care about the `banner` and `tags` fields for now, but this can be extended.
/// The `tags` field uses `serde_yaml::Value` to gracefully handle any YAML type:
/// arrays, strings, numbers, null — without cascading deserialization failures
/// that would lose the `banner` field.
#[derive(Debug, Deserialize, Default)]
struct FrontmatterYaml {
    #[serde(default)]
    banner: Option<String>,
    #[serde(default)]
    tags: Option<serde_yaml::Value>,
}

/// Converts a `serde_yaml::Value` (from the `tags` frontmatter field) into a `Vec<String>`.
///
/// Supported formats:
/// - Array: `tags: [a, b, c]` or `tags:\n  - a\n  - b` → `["a", "b", "c"]`
/// - String: `tags: single-tag` → `["single-tag"]`
/// - Number/Bool/Null/other: treated as empty (graceful degradation, no cascade)
fn value_to_tags(value: serde_yaml::Value) -> Option<Vec<String>> {
    match value {
        serde_yaml::Value::Sequence(seq) => {
            let tags: Vec<String> = seq
                .into_iter()
                .filter_map(|v| match v {
                    serde_yaml::Value::String(s) => {
                        let trimmed = s.trim();
                        if trimmed.is_empty() {
                            None
                        } else {
                            Some(trimmed.to_string())
                        }
                    }
                    // Non-string array elements are silently skipped
                    _ => None,
                })
                .collect();
            Some(tags)
        }
        serde_yaml::Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Some(vec![])
            } else {
                Some(vec![trimmed.to_string()])
            }
        }
        // Numbers, bools, null, etc. — treat as empty tags, no cascade
        _ => None,
    }
}

/// Parses YAML frontmatter from note content and extracts the `banner` and `tags` fields.
///
/// Frontmatter is expected at the very start of the content, enclosed between
/// `---` delimiters:
///
/// ```markdown
/// ---
/// banner: images/my-header.jpg
/// title: My Note
/// ---
/// Note content here...
/// ```
///
/// If the content has no frontmatter, or if the frontmatter doesn't contain
/// a `banner` field, returns `Frontmatter { banner: None }`.
///
/// Only the first pair of `---` delimiters is considered. The opening `---`
/// must be on the first line of the trimmed content.
pub fn parse_frontmatter(content: &str) -> Frontmatter {
    let trimmed = content.trim_start();

    // Frontmatter must start with --- on the first line
    if !trimmed.starts_with("---") {
        return Frontmatter::default();
    }

    // Find the closing ---
    let after_opening = &trimmed[3..];
    let rest = after_opening
        .trim_start_matches('\n')
        .trim_start_matches('\r');

    // Find the closing --- on its own line
    let closing_pos = rest.lines().position(|line| line.trim() == "---");

    let yaml_str = match closing_pos {
        Some(pos) => rest.lines().take(pos).collect::<Vec<_>>().join("\n"),
        None => return Frontmatter::default(), // No closing --- found
    };

    // Parse the YAML
    match serde_yaml::from_str::<FrontmatterYaml>(&yaml_str) {
        Ok(parsed) => Frontmatter {
            banner: parsed.banner,
            tags: parsed.tags.and_then(value_to_tags),
        },
        Err(e) => {
            tracing::debug!("Failed to parse frontmatter YAML: {}", e);
            Frontmatter::default()
        }
    }
}

/// Locate the YAML frontmatter block within `content`.
///
/// Returns `(yaml_start, yaml_end, body_start)` byte offsets where:
/// - `yaml_start` is the byte just after the opening `---\n`
/// - `yaml_end` is the start of the closing `---` line
/// - `body_start` is the start of the body content after the closing `---`
///
/// Returns `None` if no valid frontmatter block is present. Mirrors the
/// JS-side `findFrontmatterBounds` semantics, including stripping leading
/// whitespace before the opening `---`.
pub fn find_frontmatter_bounds(content: &str) -> Option<(usize, usize, usize)> {
    let trimmed_start = content.len() - content.trim_start().len();
    let rest = &content[trimmed_start..];
    if !rest.starts_with("---") {
        return None;
    }
    let after_dashes = trimmed_start + 3;
    // The opening `---` must be followed by a newline (no inline content).
    let nl_after_opening = content[after_dashes..].find('\n')?;
    let yaml_start = after_dashes + nl_after_opening + 1;

    // Locate the closing `---` line.
    // First, check for the empty-frontmatter case: the content right after the
    // opening delimiter's newline starts with `---` (e.g. "---\n---\nBody").
    if content[yaml_start..].starts_with("---") {
        let close_idx = yaml_start;
        let after_close = close_idx + 3;
        let next = content.as_bytes().get(after_close).copied();
        if next.is_none() || next == Some(b'\n') || next == Some(b'\r') {
            let body_start = match next {
                Some(b'\r') if content.as_bytes().get(after_close + 1) == Some(&b'\n') => {
                    after_close + 2
                }
                Some(b'\n') => after_close + 1,
                None => content.len(),
                _ => after_close + 1,
            };
            return Some((yaml_start, close_idx, body_start));
        }
    }

    // General case: search for `\n---` as the closing delimiter.
    let mut search_pos = yaml_start;
    loop {
        let rel_idx = content[search_pos..].find("\n---")?;
        let close_idx = search_pos + rel_idx + 1; // point at the '-'
                                                  // The closing `---` must terminate the line (end-of-string, \n, or \r).
        let after_close = close_idx + 3;
        let next = content.as_bytes().get(after_close).copied();
        if next.is_none() || next == Some(b'\n') || next == Some(b'\r') {
            let body_start = match next {
                Some(b'\r') if content.as_bytes().get(after_close + 1) == Some(&b'\n') => {
                    after_close + 2
                }
                Some(b'\n') => after_close + 1,
                None => content.len(),
                _ => after_close + 1,
            };
            return Some((yaml_start, close_idx, body_start));
        }
        // The `---` didn't end the line — keep searching past this occurrence.
        search_pos = close_idx + 1;
    }
}

/// Render a YAML scalar string literal.
///
/// We always emit a quoted form when the value contains characters that YAML
/// would parse as something other than a plain scalar (leading whitespace,
/// `:`, `#`, `[`, `{`, `&`, `*`, `!`, `|`, `>`, `'`, `"`, etc.) — matching
/// what the frontend writes. Otherwise the value is emitted bare. This keeps
/// round-trips identical for simple values like `"high"` or `"2026-05-14"`
/// while remaining safe for tricky inputs.
fn yaml_quote_if_needed(value: &str) -> String {
    let trimmed = value.trim();
    let needs_quoting = trimmed.is_empty()
        || trimmed != value
        || value.contains(['"', '\'', ':', '#', '\n', '\r'])
        || value.starts_with(['[', '{', '&', '*', '!', '|', '>', '@', '`', '?'])
        || matches!(
            value.to_ascii_lowercase().as_str(),
            "true" | "false" | "null" | "yes" | "no" | "on" | "off" | "~"
        );
    if needs_quoting {
        let escaped = value.replace('\\', "\\\\").replace('"', "\\\"");
        format!("\"{}\"", escaped)
    } else {
        value.to_string()
    }
}

/// Parse the frontmatter into a flat string map, *excluding* `tags` (which
/// has a dedicated array shape via `parse_frontmatter().tags`) and `banner`
/// (managed separately via the banner picker flow).
///
/// Scalar values are rendered back to strings via YAML's debug `to_string`
/// form, then trimmed. List values (other than `tags`, which is already
/// excluded) are joined as comma-separated strings. This is lossy for nested
/// structures but matches the frontend's `AttributesModal` flat-map shape.
pub fn parse_frontmatter_raw(content: &str) -> HashMap<String, String> {
    let (yaml_start, yaml_end, _) = match find_frontmatter_bounds(content) {
        Some(b) => b,
        None => return HashMap::new(),
    };
    let yaml_block = &content[yaml_start..yaml_end];

    let parsed: serde_yaml::Mapping = match serde_yaml::from_str(yaml_block) {
        Ok(serde_yaml::Value::Mapping(m)) => m,
        _ => return HashMap::new(),
    };

    let mut out = HashMap::new();
    for (k, v) in parsed.into_iter() {
        let key = match k.as_str() {
            Some(s) => s.to_string(),
            None => continue,
        };
        if key == "tags" || key == "banner" {
            continue;
        }
        let value_str = match v {
            serde_yaml::Value::String(s) => s,
            serde_yaml::Value::Number(n) => n.to_string(),
            serde_yaml::Value::Bool(b) => b.to_string(),
            serde_yaml::Value::Null => String::new(),
            serde_yaml::Value::Sequence(seq) => seq
                .into_iter()
                .filter_map(|v| match v {
                    serde_yaml::Value::String(s) => Some(s),
                    serde_yaml::Value::Number(n) => Some(n.to_string()),
                    serde_yaml::Value::Bool(b) => Some(b.to_string()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join(", "),
            // Nested mapping / tagged values are dropped — flat string map only.
            _ => continue,
        };
        out.insert(key, value_str);
    }
    out
}

/// Insert or update a single `key: value` line in the frontmatter.
///
/// - If no frontmatter exists, a new block is created at the top of the file.
/// - If the key exists, its value is replaced (preserving leading position).
/// - If the key is new, it is appended just before the closing `---`.
///
/// Existing keys are matched by trimmed name on lines whose first non-space
/// token is followed by `:`. Multi-line YAML values (e.g. block sequences
/// rooted at this key) are not handled — callers needing array semantics
/// should use `set_tags_in_frontmatter`.
pub fn set_frontmatter_key(content: &str, key: &str, value: &str) -> String {
    set_frontmatter_key_raw(content, key, &yaml_quote_if_needed(value))
}

/// Lower-level variant of `set_frontmatter_key` that writes the rendered
/// `value_yaml` verbatim — no quoting. Internal use only; callers must ensure
/// the value is already valid YAML (e.g. an inline array `[a, b]`).
fn set_frontmatter_key_raw(content: &str, key: &str, value_yaml: &str) -> String {
    let formatted = format!("{}: {}", key, value_yaml);

    let (yaml_start, yaml_end, _) = match find_frontmatter_bounds(content) {
        Some(b) => b,
        None => {
            // Create a fresh frontmatter block. Trim leading newline-only
            // gap so we don't double-space against existing body content.
            let body = content.trim_start_matches('\n');
            return format!("---\n{}\n---\n{}", formatted, body);
        }
    };

    let yaml_block = &content[yaml_start..yaml_end];
    let mut lines: Vec<String> = yaml_block.lines().map(|s| s.to_string()).collect();
    let mut found = false;
    for line in lines.iter_mut() {
        let trimmed = line.trim_start();
        if let Some(colon) = trimmed.find(':') {
            let line_key = trimmed[..colon].trim();
            if line_key == key {
                *line = formatted.clone();
                found = true;
                break;
            }
        }
    }
    if !found {
        lines.push(formatted);
    }
    let new_yaml = lines.join("\n");
    format!(
        "{}{}\n{}",
        &content[..yaml_start],
        new_yaml,
        &content[yaml_end..]
    )
}

/// Remove a key from frontmatter. No-op if the key isn't present or there is
/// no frontmatter. If the removed key was the only entry in the block, the
/// frontmatter delimiters are removed too (matching the frontend's behavior).
///
/// Multi-line block sequences are detected by indentation: subsequent lines
/// that are bullet items (`- ...`) immediately following the matched key are
/// also removed.
pub fn remove_frontmatter_key(content: &str, key: &str) -> String {
    let (yaml_start, yaml_end, body_start) = match find_frontmatter_bounds(content) {
        Some(b) => b,
        None => return content.to_string(),
    };
    let yaml_block = &content[yaml_start..yaml_end];
    let original_lines: Vec<&str> = yaml_block.lines().collect();
    let mut kept: Vec<String> = Vec::new();
    let mut skipping_list = false;
    for line in &original_lines {
        let trimmed = line.trim_start();
        if skipping_list {
            if trimmed.starts_with("- ") || trimmed.is_empty() {
                continue;
            }
            skipping_list = false;
        }
        if let Some(colon) = trimmed.find(':') {
            let line_key = trimmed[..colon].trim();
            if line_key == key {
                // If the value is empty, the key may have a block-sequence
                // continuation on following lines — skip those too.
                let after_colon = trimmed[colon + 1..].trim();
                if after_colon.is_empty() {
                    skipping_list = true;
                }
                continue;
            }
        }
        kept.push((*line).to_string());
    }

    let any_remaining = kept.iter().any(|l| !l.trim().is_empty());
    if !any_remaining {
        // Drop the whole frontmatter block.
        return content[body_start..].to_string();
    }

    let new_yaml = kept.join("\n");
    let body = &content[body_start..];
    format!("---\n{}\n---\n{}", new_yaml, body)
}

/// Replace the `tags:` array in frontmatter with the given list, formatted as
/// an inline YAML array (e.g. `tags: [rust, design]`). An empty `tags` list
/// removes the key entirely. Creates a frontmatter block if none exists.
pub fn set_tags_in_frontmatter(content: &str, tags: &[String]) -> String {
    if tags.is_empty() {
        return remove_frontmatter_key(content, "tags");
    }
    let inline = format!(
        "[{}]",
        tags.iter()
            .map(|t| yaml_quote_if_needed(t))
            .collect::<Vec<_>>()
            .join(", ")
    );
    set_frontmatter_key_raw(content, "tags", &inline)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_frontmatter_with_banner() {
        let content = "---\nbanner: images/header.jpg\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("images/header.jpg".to_string()));
    }

    #[test]
    fn parse_frontmatter_without_banner() {
        let content = "---\ntitle: My Note\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert!(fm.banner.is_none());
    }

    #[test]
    fn parse_frontmatter_empty() {
        let content = "---\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert!(fm.banner.is_none());
    }

    #[test]
    fn no_frontmatter() {
        let content = "Just a regular note\nNo frontmatter here";
        let fm = parse_frontmatter(content);
        assert!(fm.banner.is_none());
    }

    #[test]
    fn frontmatter_with_multiple_fields() {
        let content =
            "---\ntitle: My Note\ntags: [test, banner]\nbanner: photos/cover.png\n---\nContent";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("photos/cover.png".to_string()));
    }

    #[test]
    fn frontmatter_with_whitespace_before_delimiter() {
        let content = "   ---\nbanner: hero.webp\n---\nContent";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("hero.webp".to_string()));
    }

    #[test]
    fn frontmatter_only_opening_delimiter() {
        let content = "---\nbanner: test.jpg\nNo closing delimiter";
        let fm = parse_frontmatter(content);
        assert!(fm.banner.is_none());
    }

    #[test]
    fn malformed_yaml_fails_gracefully() {
        let content = "---\nbanner: [broken yaml\n---\nContent";
        let fm = parse_frontmatter(content);
        assert!(fm.banner.is_none());
    }

    #[test]
    fn banner_with_path_containing_spaces() {
        let content = "---\nbanner: My Images/header photo.jpg\n---\nContent";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("My Images/header photo.jpg".to_string()));
    }

    #[test]
    fn banner_value_null() {
        let content = "---\nbanner:\n---\nContent";
        let fm = parse_frontmatter(content);
        assert!(fm.banner.is_none());
    }

    #[test]
    fn parse_frontmatter_with_tags_array() {
        let content = "---\ntags: [design, ideas, rust]\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert_eq!(
            fm.tags,
            Some(vec![
                "design".to_string(),
                "ideas".to_string(),
                "rust".to_string()
            ])
        );
    }

    #[test]
    fn parse_frontmatter_with_tags_multiline() {
        let content = "---\ntags:\n  - design\n  - ideas\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert_eq!(
            fm.tags,
            Some(vec!["design".to_string(), "ideas".to_string()])
        );
    }

    #[test]
    fn parse_frontmatter_with_banner_and_tags() {
        let content = "---\nbanner: images/header.jpg\ntags: [rust, programming]\n---\nContent";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("images/header.jpg".to_string()));
        assert_eq!(
            fm.tags,
            Some(vec!["rust".to_string(), "programming".to_string()])
        );
    }

    #[test]
    fn parse_frontmatter_tags_empty_array() {
        let content = "---\ntags: []\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.tags, Some(vec![]));
    }

    #[test]
    fn parse_frontmatter_tags_missing() {
        let content = "---\ntitle: My Note\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert!(fm.tags.is_none());
    }

    #[test]
    fn parse_frontmatter_tags_bare_string() {
        let content = "---\ntags: design\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.tags, Some(vec!["design".to_string()]));
    }

    #[test]
    fn parse_frontmatter_tags_non_array_preserves_banner() {
        // A non-array tags value (e.g., a number) should not cascade failure to banner
        let content = "---\nbanner: images/header.jpg\ntags: 42\n---\nContent";
        let fm = parse_frontmatter(content);
        // Banner should still be parsed even if tags is a non-string/non-array value
        assert_eq!(fm.banner, Some("images/header.jpg".to_string()));
    }

    #[test]
    fn parse_frontmatter_tags_bare_string_with_banner() {
        let content = "---\nbanner: cover.jpg\ntags: single-tag\n---\nContent";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("cover.jpg".to_string()));
        assert_eq!(fm.tags, Some(vec!["single-tag".to_string()]));
    }

    // --- parse_frontmatter_raw -------------------------------------------------

    #[test]
    fn parse_raw_excludes_tags_and_banner() {
        let content =
            "---\nbanner: img.jpg\ntags: [a, b]\ntitle: My Note\nstatus: draft\n---\nbody";
        let raw = parse_frontmatter_raw(content);
        assert!(!raw.contains_key("banner"));
        assert!(!raw.contains_key("tags"));
        assert_eq!(raw.get("title").map(String::as_str), Some("My Note"));
        assert_eq!(raw.get("status").map(String::as_str), Some("draft"));
    }

    #[test]
    fn parse_raw_no_frontmatter() {
        let raw = parse_frontmatter_raw("Just a note body\nwith no fm");
        assert!(raw.is_empty());
    }

    #[test]
    fn parse_raw_handles_scalars_of_different_types() {
        let content = "---\nnum: 42\nflag: true\nname: alice\n---\nbody";
        let raw = parse_frontmatter_raw(content);
        assert_eq!(raw.get("num").map(String::as_str), Some("42"));
        assert_eq!(raw.get("flag").map(String::as_str), Some("true"));
        assert_eq!(raw.get("name").map(String::as_str), Some("alice"));
    }

    // --- set_frontmatter_key ---------------------------------------------------

    #[test]
    fn set_key_creates_frontmatter_block() {
        let out = set_frontmatter_key("Just body text", "title", "Hello");
        assert!(out.starts_with("---\ntitle: Hello\n---\n"));
        assert!(out.ends_with("Just body text"));
    }

    #[test]
    fn set_key_updates_existing_key() {
        let content = "---\ntitle: Old\nstatus: draft\n---\nbody";
        let out = set_frontmatter_key(content, "title", "New");
        assert!(out.contains("title: New"));
        assert!(!out.contains("title: Old"));
        assert!(out.contains("status: draft"));
        assert!(out.ends_with("body"));
    }

    #[test]
    fn set_key_appends_new_key() {
        let content = "---\ntitle: Hello\n---\nbody";
        let out = set_frontmatter_key(content, "status", "draft");
        assert!(out.contains("title: Hello"));
        assert!(out.contains("status: draft"));
        // Body preserved
        assert!(out.ends_with("body"));
    }

    #[test]
    fn set_key_quotes_value_with_special_chars() {
        let content = "---\nfoo: bar\n---\nbody";
        let out = set_frontmatter_key(content, "url", "https://example.com/a:b");
        // Colons in the value trigger quoting.
        assert!(out.contains("url: \"https://example.com/a:b\""));
    }

    #[test]
    fn set_key_preserves_unrelated_keys() {
        let content = "---\nbanner: img.jpg\ntags: [a]\ntitle: T\n---\nbody";
        let out = set_frontmatter_key(content, "priority", "high");
        assert!(out.contains("banner: img.jpg"));
        assert!(out.contains("tags: [a]"));
        assert!(out.contains("title: T"));
        assert!(out.contains("priority: high"));
    }

    // --- remove_frontmatter_key ------------------------------------------------

    #[test]
    fn remove_key_no_op_when_missing() {
        let content = "---\ntitle: Hello\n---\nbody";
        let out = remove_frontmatter_key(content, "nope");
        assert_eq!(out, content);
    }

    #[test]
    fn remove_key_no_frontmatter() {
        let out = remove_frontmatter_key("just a body", "title");
        assert_eq!(out, "just a body");
    }

    #[test]
    fn remove_key_drops_block_when_last_key() {
        let content = "---\ntitle: Hello\n---\nbody";
        let out = remove_frontmatter_key(content, "title");
        assert_eq!(out, "body");
    }

    #[test]
    fn remove_key_keeps_other_keys() {
        let content = "---\ntitle: Hello\nstatus: draft\n---\nbody";
        let out = remove_frontmatter_key(content, "title");
        assert!(!out.contains("title:"));
        assert!(out.contains("status: draft"));
        assert!(out.ends_with("body"));
    }

    #[test]
    fn remove_key_with_block_sequence() {
        let content = "---\ntags:\n  - one\n  - two\ntitle: T\n---\nbody";
        let out = remove_frontmatter_key(content, "tags");
        assert!(!out.contains("tags:"));
        assert!(!out.contains("- one"));
        assert!(!out.contains("- two"));
        assert!(out.contains("title: T"));
    }

    // --- set_tags_in_frontmatter -----------------------------------------------

    #[test]
    fn set_tags_creates_inline_array() {
        let content = "Just body";
        let out = set_tags_in_frontmatter(content, &["rust".to_string(), "design".to_string()]);
        assert!(out.contains("tags: [rust, design]"));
        assert!(out.ends_with("Just body"));
    }

    #[test]
    fn set_tags_replaces_existing() {
        let content = "---\ntags: [old]\ntitle: T\n---\nbody";
        let out = set_tags_in_frontmatter(content, &["new1".to_string(), "new2".to_string()]);
        assert!(out.contains("tags: [new1, new2]"));
        assert!(!out.contains("tags: [old]"));
        assert!(out.contains("title: T"));
    }

    #[test]
    fn set_tags_empty_removes_key() {
        let content = "---\ntags: [a, b]\ntitle: T\n---\nbody";
        let out = set_tags_in_frontmatter(content, &[]);
        assert!(!out.contains("tags:"));
        assert!(out.contains("title: T"));
    }

    #[test]
    fn set_tags_empty_with_only_tags_removes_block() {
        let content = "---\ntags: [a]\n---\nbody";
        let out = set_tags_in_frontmatter(content, &[]);
        assert_eq!(out, "body");
    }

    #[test]
    fn round_trip_set_then_parse() {
        // Setting tags then parsing should yield the same list.
        let content = "Just body";
        let out = set_tags_in_frontmatter(content, &["rust".to_string(), "fp".to_string()]);
        let fm = parse_frontmatter(&out);
        assert_eq!(fm.tags, Some(vec!["rust".to_string(), "fp".to_string()]));
    }

    #[test]
    fn round_trip_set_attribute_then_parse_raw() {
        let content = "---\ntitle: Hello\n---\nbody";
        let out = set_frontmatter_key(content, "priority", "high");
        let raw = parse_frontmatter_raw(&out);
        assert_eq!(raw.get("priority").map(String::as_str), Some("high"));
        assert_eq!(raw.get("title").map(String::as_str), Some("Hello"));
    }

    // --- find_frontmatter_bounds -----------------------------------------------

    #[test]
    fn find_bounds_normal_frontmatter() {
        let content = "---\nbanner: img.jpg\n---\nBody text";
        let (yaml_start, yaml_end, body_start) = find_frontmatter_bounds(content).unwrap();
        assert_eq!(&content[yaml_start..yaml_end], "banner: img.jpg\n");
        assert_eq!(&content[body_start..], "Body text");
    }

    #[test]
    fn find_bounds_empty_frontmatter() {
        // Empty frontmatter: opening --- immediately followed by closing ---
        let content = "---\n---\nBody text";
        let (yaml_start, yaml_end, body_start) = find_frontmatter_bounds(content).unwrap();
        // yaml_start == yaml_end means zero-length YAML block
        assert_eq!(yaml_start, yaml_end);
        assert_eq!(&content[body_start..], "Body text");
    }

    #[test]
    fn find_bounds_no_frontmatter() {
        assert!(find_frontmatter_bounds("Just a plain note").is_none());
    }

    #[test]
    fn find_bounds_crlf_frontmatter() {
        let content = "---\r\ntags: [rust]\r\n---\r\nHello CRLF";
        let (yaml_start, yaml_end, body_start) = find_frontmatter_bounds(content).unwrap();
        assert_eq!(content[yaml_start..yaml_end].trim(), "tags: [rust]");
        assert_eq!(&content[body_start..], "Hello CRLF");
    }

    #[test]
    fn find_bounds_empty_frontmatter_crlf() {
        // Empty frontmatter with CRLF line endings
        let content = "---\r\n---\r\nBody CRLF";
        let (yaml_start, yaml_end, body_start) = find_frontmatter_bounds(content).unwrap();
        assert_eq!(yaml_start, yaml_end);
        assert_eq!(&content[body_start..], "Body CRLF");
    }
}
