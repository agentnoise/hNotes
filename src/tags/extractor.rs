/// Tag extraction module for parsing `tags:` field from YAML frontmatter.
///
/// Extraction rules:
/// - Tags are extracted exclusively from the `tags:` field in YAML frontmatter
/// - The `tags:` field accepts both inline array format (`tags: [a, b, c]`) and
///   multi-line format (`tags:\n  - a\n  - b`)
/// - Inline `#tag` syntax in note content is NOT recognized — it is treated as plain text
/// - Tags in fenced code blocks, inline code, headings, etc. are irrelevant since
///   only the frontmatter is parsed
/// - Empty tag strings are filtered out
use std::collections::HashSet;

use crate::frontmatter::parse_frontmatter;

/// Extracts all unique tags from the `tags:` field in a note's YAML frontmatter.
///
/// Returns a `HashSet` of tag names (strings from the `tags:` array).
/// If the note has no frontmatter or no `tags:` field, returns an empty set.
pub fn extract_tags(content: &str) -> HashSet<String> {
    let frontmatter = parse_frontmatter(content);

    match frontmatter.tags {
        Some(tags) => tags
            .into_iter()
            .filter(|tag| !tag.trim().is_empty())
            .map(|tag| tag.trim().to_string())
            .collect(),
        None => HashSet::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_frontmatter_tags_array() {
        let content = "---\ntags: [design, ideas]\n---\nNote content";
        let tags = extract_tags(content);
        assert!(tags.contains("design"));
        assert!(tags.contains("ideas"));
        assert_eq!(tags.len(), 2);
    }

    #[test]
    fn test_frontmatter_tags_multiline() {
        let content = "---\ntags:\n  - rust\n  - programming\n---\nContent";
        let tags = extract_tags(content);
        assert!(tags.contains("rust"));
        assert!(tags.contains("programming"));
        assert_eq!(tags.len(), 2);
    }

    #[test]
    fn test_no_frontmatter() {
        let content = "Just a regular note\nNo frontmatter here";
        let tags = extract_tags(content);
        assert!(tags.is_empty());
    }

    #[test]
    fn test_frontmatter_without_tags() {
        let content = "---\ntitle: My Note\nbanner: img.jpg\n---\nContent";
        let tags = extract_tags(content);
        assert!(tags.is_empty());
    }

    #[test]
    fn test_inline_hash_tags_not_extracted() {
        let content = "This has #rust and #programming in the body but no frontmatter";
        let tags = extract_tags(content);
        assert!(
            tags.is_empty(),
            "Inline #tag syntax should not be extracted as tags"
        );
    }

    #[test]
    fn test_inline_hash_tags_ignored_even_with_frontmatter() {
        let content = "---\ntags: [design]\n---\nThis has #rust and #programming in the body";
        let tags = extract_tags(content);
        assert!(tags.contains("design"));
        assert!(!tags.contains("rust"));
        assert!(!tags.contains("programming"));
        assert_eq!(tags.len(), 1);
    }

    #[test]
    fn test_empty_tags_array() {
        let content = "---\ntags: []\n---\nContent";
        let tags = extract_tags(content);
        assert!(tags.is_empty());
    }

    #[test]
    fn test_tags_with_banner() {
        let content = "---\nbanner: img.jpg\ntags: [rust, web]\n---\nContent";
        let tags = extract_tags(content);
        assert!(tags.contains("rust"));
        assert!(tags.contains("web"));
        assert_eq!(tags.len(), 2);
    }

    #[test]
    fn test_whitespace_in_tags_trimmed() {
        let content = "---\ntags:\n  -  spaced  \n  -  tag  \n---\nContent";
        let tags = extract_tags(content);
        assert!(tags.contains("spaced"));
        assert!(tags.contains("tag"));
        assert_eq!(tags.len(), 2);
    }

    #[test]
    fn test_empty_tag_strings_filtered() {
        let content = "---\ntags:\n  - valid\n  - ''\n  - also-valid\n---\nContent";
        let tags = extract_tags(content);
        assert!(tags.contains("valid"));
        assert!(tags.contains("also-valid"));
        assert_eq!(tags.len(), 2);
    }

    #[test]
    fn test_multiple_notes_distinct_tags() {
        // Verify that tags from different notes don't interfere
        let content1 = "---\ntags: [rust, systems]\n---\nRust note";
        let content2 = "---\ntags: [python, web]\n---\nPython note";

        let tags1 = extract_tags(content1);
        let tags2 = extract_tags(content2);

        assert!(tags1.contains("rust"));
        assert!(tags1.contains("systems"));
        assert!(!tags1.contains("python"));
        assert!(tags2.contains("python"));
        assert!(tags2.contains("web"));
    }

    #[test]
    fn test_bare_string_tags_value() {
        // If tags is set to a bare string (not an array), it should be
        // treated as a single-element tag list
        let content = "---\ntags: design\n---\nContent";
        let tags = extract_tags(content);
        assert_eq!(tags.len(), 1);
        assert!(tags.contains("design"));
    }

    #[test]
    fn test_numeric_tags_value() {
        // If tags is set to a number (non-string, non-array), serde returns default
        // and we get no tags (graceful degradation, banner not affected)
        let content = "---\nbanner: img.jpg\ntags: 42\n---\nContent";
        let tags = extract_tags(content);
        assert!(
            tags.is_empty(),
            "Numeric tags value should produce no tags"
        );
    }
}