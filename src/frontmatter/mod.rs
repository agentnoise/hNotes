/// Frontmatter parsing module for extracting structured metadata from note content.
///
/// Notes can contain YAML frontmatter delimited by `---` at the top of the file.
/// This module parses the frontmatter and extracts specific fields like `banner`.
use serde::Deserialize;

/// Parsed frontmatter fields from a note's YAML header.
#[derive(Debug, Default)]
pub struct Frontmatter {
    /// The `banner` field value, if present. A relative path to an image file.
    pub banner: Option<String>,
}

/// Intermediate struct for deserializing the full frontmatter YAML.
/// We only care about the `banner` field for now, but this can be extended.
#[derive(Debug, Deserialize, Default)]
struct FrontmatterYaml {
    #[serde(default)]
    banner: Option<String>,
}

/// Parses YAML frontmatter from note content and extracts the `banner` field.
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
}
