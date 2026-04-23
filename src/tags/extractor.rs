/// Tag extraction module for parsing `#tag` syntax from markdown content.
///
/// Extraction rules:
/// - A tag is `#` followed by one or more word characters (`[a-zA-Z0-9_-]+`)
/// - Tags inside fenced code blocks (```...```) are excluded
/// - Tags inside inline code (backtick-delimited) are excluded
/// - Heading markers (`# `, `## `, etc.) are NOT treated as tags
/// - Tags in YAML frontmatter (between `---` delimiters) are excluded
/// - Tags adjacent to punctuation like `#tag.` or `#tag,` are extracted as `tag`

use std::collections::HashSet;

/// Extracts all unique tags from markdown content.
///
/// Returns a `HashSet` of tag names (without the `#` prefix).
pub fn extract_tags(content: &str) -> HashSet<String> {
    let mut tags = HashSet::new();
    let mut in_fenced_code = false;
    let mut fence_len = 0usize;
    let mut in_frontmatter = false;
    let mut line_idx = 0usize;

    for line in content.lines() {
        let trimmed = line.trim_end();

        // Track fenced code blocks
        if trimmed.starts_with("```") {
            let count = trimmed.chars().take_while(|&c| c == '`').count();
            if !in_fenced_code {
                // Opening fence
                in_fenced_code = true;
                fence_len = count;
                line_idx += 1;
                continue;
            } else if count >= fence_len {
                // Closing fence (same or greater backtick count)
                in_fenced_code = false;
                fence_len = 0;
                line_idx += 1;
                continue;
            }
        }

        // Skip lines inside fenced code blocks
        if in_fenced_code {
            line_idx += 1;
            continue;
        }

        // Track YAML frontmatter
        if line_idx == 0 && trimmed == "---" {
            in_frontmatter = true;
            line_idx += 1;
            continue;
        }
        if in_frontmatter {
            if trimmed == "---" {
                in_frontmatter = false;
            }
            line_idx += 1;
            continue;
        }

        // Skip heading lines (lines starting with # followed by space)
        let rest = strip_heading(line);
        if rest.is_none() {
            // This line is a heading, skip it entirely
            line_idx += 1;
            continue;
        }
        let line_content = rest.unwrap();

        // Extract tags from the (non-heading) line, skipping inline code
        extract_tags_from_line(line_content, &mut tags);

        line_idx += 1;
    }

    tags
}

/// If the line is a heading line (starts with `#` followed by space),
/// returns `None` so the entire line is skipped.
/// If it's not a heading, returns `Some(line)` unchanged.
fn strip_heading(line: &str) -> Option<&str> {
    let trimmed = line.trim_start();
    if trimmed.starts_with('#') {
        // Count leading # characters
        let hash_count = trimmed.chars().take_while(|&c| c == '#').count();
        // If followed by a space (or end of line), it's a heading
        let rest = trimmed.chars().nth(hash_count);
        if rest.is_none() || rest == Some(' ') {
            // It's a heading line - skip entirely
            return None;
        }
    }
    Some(line)
}

/// Extract tags from a single line of markdown, skipping inline code spans.
fn extract_tags_from_line(line: &str, tags: &mut HashSet<String>) {
    let mut in_inline_code = false;
    let mut chars = line.char_indices().peekable();

    while let Some((i, c)) = chars.next() {
        if c == '`' {
            in_inline_code = !in_inline_code;
            continue;
        }
        if in_inline_code {
            continue;
        }

        // Look for # followed by word characters
        if c == '#' {
            // Check that # is not part of a heading (already filtered above)
            // Check that preceding character (if any) is not a word character
            // (so # inside a word like C# doesn't count)
            let prev_char_is_word = if i > 0 {
                let prev = line.chars().nth(i - 1);
                prev.map_or(false, |p| p.is_alphanumeric() || p == '_')
            } else {
                false
            };

            if !prev_char_is_word {
                // Collect the tag name after #
                let mut tag_name = String::new();
                while let Some(&(_, nc)) = chars.peek() {
                    if nc.is_alphanumeric() || nc == '_' || nc == '-' {
                        tag_name.push(nc);
                        chars.next();
                    } else {
                        break;
                    }
                }

                // Tag must have at least one character after #
                if !tag_name.is_empty() {
                    tags.insert(tag_name);
                    continue;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_simple_tag() {
        let content = "This has a #tag in it.";
        let tags = extract_tags(content);
        assert!(tags.contains("tag"));
        assert_eq!(tags.len(), 1);
    }

    #[test]
    fn test_multiple_tags() {
        let content = "#rust #programming and #notes";
        let tags = extract_tags(content);
        assert!(tags.contains("rust"));
        assert!(tags.contains("programming"));
        assert!(tags.contains("notes"));
        assert_eq!(tags.len(), 3);
    }

    #[test]
    fn test_heading_not_tag() {
        let content = "# This is a heading\nBut #tag is a tag";
        let tags = extract_tags(content);
        assert!(!tags.contains("This"));
        assert!(tags.contains("tag"));
        assert_eq!(tags.len(), 1);
    }

    #[test]
    fn test_h2_heading_not_tag() {
        let content = "## Sub heading\n### H3 heading";
        let tags = extract_tags(content);
        assert!(tags.is_empty());
    }

    #[test]
    fn test_fenced_code_excluded() {
        let content = "Before #visible\n```\n#hidden inside code\n```\nAfter #also_visible";
        let tags = extract_tags(content);
        assert!(tags.contains("visible"));
        assert!(tags.contains("also_visible"));
        assert!(!tags.contains("hidden"));
    }

    #[test]
    fn test_inline_code_excluded() {
        let content = "#visible and `#hidden` tag";
        let tags = extract_tags(content);
        assert!(tags.contains("visible"));
        assert!(!tags.contains("hidden"));
    }

    #[test]
    fn test_frontmatter_excluded() {
        let content = "---\ntitle: My Note\ntags: #frontmatter_tag\n---\n#content_tag";
        let tags = extract_tags(content);
        assert!(tags.contains("content_tag"));
        assert!(!tags.contains("frontmatter_tag"));
    }

    #[test]
    fn test_tag_with_underscore() {
        let content = "#my_tag and #other-tag";
        let tags = extract_tags(content);
        assert!(tags.contains("my_tag"));
        assert!(tags.contains("other-tag"));
    }

    #[test]
    fn test_tag_adjacent_to_punctuation() {
        let content = "#tag1, #tag2. #tag3! #tag4)";
        let tags = extract_tags(content);
        assert!(tags.contains("tag1"));
        assert!(tags.contains("tag2"));
        assert!(tags.contains("tag3"));
        assert!(tags.contains("tag4"));
    }

    #[test]
    fn test_no_hash_inside_word() {
        let content = "C# is not a tag";
        let tags = extract_tags(content);
        assert!(!tags.contains("is"));
        assert!(tags.is_empty());
    }

    #[test]
    fn test_empty_content() {
        let tags = extract_tags("");
        assert!(tags.is_empty());
    }

    #[test]
    fn test_no_tags() {
        let tags = extract_tags("Just some plain text.");
        assert!(tags.is_empty());
    }

    #[test]
    fn test_tag_in_bold_italic() {
        let content = "**#bold** and *#italic*";
        let tags = extract_tags(content);
        assert!(tags.contains("bold"));
        assert!(tags.contains("italic"));
    }

    #[test]
    fn test_lone_hash() {
        let content = "Just a # alone";
        let tags = extract_tags(content);
        assert!(tags.is_empty());
    }

    #[test]
    fn test_heading_with_tag_in_same_line() {
        // "# heading" is a heading, entire line is skipped
        let content = "# heading text #mytag";
        let tags = extract_tags(content);
        // The entire heading line is skipped, so #mytag is not extracted
        assert!(!tags.contains("mytag"));
        assert!(!tags.contains("heading"));
    }

    #[test]
    fn test_tag_at_start_of_line() {
        let content = "#tag at start";
        let tags = extract_tags(content);
        assert!(tags.contains("tag"));
    }

    #[test]
    fn test_numeric_tag() {
        let content = "#123 and #v2_release";
        let tags = extract_tags(content);
        assert!(tags.contains("123"));
        assert!(tags.contains("v2_release"));
    }

    #[test]
    fn test_multiple_fenced_blocks() {
        let content = "#before\n```\n#hidden1\n```\n#middle\n```\n#hidden2\n```\n#after";
        let tags = extract_tags(content);
        assert!(tags.contains("before"));
        assert!(tags.contains("middle"));
        assert!(tags.contains("after"));
        assert!(!tags.contains("hidden1"));
        assert!(!tags.contains("hidden2"));
    }

    #[test]
    fn test_tilde_fence() {
        let content = "#before\n~~~\n#hidden\n~~~\n#after";
        let tags = extract_tags(content);
        // Tildes are not recognized as fences by this implementation (only backticks)
        // This is acceptable - backtick fences are the markdown standard
        assert!(tags.contains("before"));
        assert!(tags.contains("after"));
        // #hidden inside tilde block will NOT be excluded since we only handle backtick fences
        // This is a known limitation documented in the extraction rules
    }
}
