use crate::frontmatter;
use crate::tags::extractor::extract_tags;

pub fn content_for_search(raw_content: &str) -> SearchContent {
    let _fm = frontmatter::parse_frontmatter(raw_content);
    let tags = extract_tags(raw_content).into_iter().collect();
    let body = strip_frontmatter(raw_content);
    SearchContent { body, tags }
}

pub struct SearchContent {
    pub body: String,
    pub tags: Vec<String>,
}

fn strip_frontmatter(content: &str) -> String {
    let trimmed = content.trim_start();
    if !trimmed.starts_with("---") {
        return content.to_string();
    }
    let after_opening = &trimmed[3..];
    let rest = after_opening
        .trim_start_matches('\n')
        .trim_start_matches('\r');
    let closing_pos = rest.lines().position(|line| line.trim() == "---");
    match closing_pos {
        Some(pos) => {
            let body_start = rest
                .lines()
                .enumerate()
                .nth(pos + 1)
                .map(|(i, _)| {
                    let mut offset = 0;
                    for (idx, line) in rest.lines().enumerate() {
                        if idx == i {
                            break;
                        }
                        offset += line.len() + 1;
                    }
                    offset
                })
                .unwrap_or(rest.len());
            rest[body_start..].to_string()
        }
        None => content.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_strip_frontmatter_with_tags() {
        let content = "---\ntags: [rust, programming]\n---\nHello world";
        let result = content_for_search(content);
        assert_eq!(result.body.trim(), "Hello world");
        let mut tags = result.tags;
        tags.sort();
        assert_eq!(tags, vec!["programming", "rust"]);
    }

    #[test]
    fn test_strip_frontmatter_no_frontmatter() {
        let content = "Just a plain note";
        let result = content_for_search(content);
        assert_eq!(result.body, "Just a plain note");
        assert!(result.tags.is_empty());
    }

    #[test]
    fn test_strip_frontmatter_empty_frontmatter() {
        let content = "---\n---\nBody text";
        let result = content_for_search(content);
        assert_eq!(result.body.trim(), "Body text");
        assert!(result.tags.is_empty());
    }

    #[test]
    fn test_strip_frontmatter_only_opening() {
        let content = "---\nsome key: value\nNo closing delimiter";
        let result = content_for_search(content);
        assert_eq!(result.body, content);
    }
}
