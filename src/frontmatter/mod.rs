/// Frontmatter parsing module for extracting structured metadata from note content.
///
/// Notes can contain YAML frontmatter delimited by `---` at the top of the file.
/// This module parses the frontmatter and extracts specific fields like `banner`
/// and `tags`.
use serde::Deserialize;

/// Parsed frontmatter fields from a note's YAML header.
#[derive(Debug, Default)]
pub struct Frontmatter {
    /// The `banner` field value, if present. A relative path to an image file.
    pub banner: Option<String>,
    /// The `tags` field value, if present. A list of tag strings from the frontmatter.
    pub tags: Option<Vec<String>>,
    /// The `database` field value, if present. A reference to a database (e.g., ".databases/mydb").
    pub database: Option<String>,
}

/// Intermediate struct for deserializing the full frontmatter YAML.
/// We only care about the `banner`, `tags`, and `database` fields for now, but this can be extended.
/// The `tags` field uses `serde_yaml::Value` to gracefully handle any YAML type:
/// arrays, strings, numbers, null — without cascading deserialization failures
/// that would lose the `banner` field.
#[derive(Debug, Deserialize, Default)]
struct FrontmatterYaml {
    #[serde(default)]
    banner: Option<String>,
    #[serde(default)]
    tags: Option<serde_yaml::Value>,
    #[serde(default)]
    database: Option<String>,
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
            database: parsed.database,
        },
        Err(e) => {
            tracing::debug!("Failed to parse frontmatter YAML: {}", e);
            Frontmatter::default()
        }
    }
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

    #[test]
    fn parse_frontmatter_with_database() {
        let content = "---\ndatabase: .databases/mydb\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.database, Some(".databases/mydb".to_string()));
    }

    #[test]
    fn parse_frontmatter_with_banner_tags_and_database() {
        let content =
            "---\nbanner: cover.jpg\ntags: [test]\ndatabase: .databases/projects\n---\nContent";
        let fm = parse_frontmatter(content);
        assert_eq!(fm.banner, Some("cover.jpg".to_string()));
        assert_eq!(fm.tags, Some(vec!["test".to_string()]));
        assert_eq!(fm.database, Some(".databases/projects".to_string()));
    }

    #[test]
    fn parse_frontmatter_database_missing() {
        let content = "---\ntitle: My Note\n---\nNote content";
        let fm = parse_frontmatter(content);
        assert!(fm.database.is_none());
    }
}
