use crate::frontmatter;

pub fn content_for_search(raw_content: &str) -> SearchContent {
    let fm = frontmatter::parse_frontmatter(raw_content);
    let tags = fm.tags.unwrap_or_default();
    // Use find_frontmatter_bounds to get the body start offset — this avoids
    // a separate frontmatter-stripping pass. The parse_frontmatter call above
    // already extracted tags; find_frontmatter_bounds gives us the body
    // boundary including empty-frontmatter blocks (e.g. "---\n---\nbody").
    // If no frontmatter at all, the entire content is the body.
    let body = match frontmatter::find_frontmatter_bounds(raw_content) {
        Some((_, _, body_start)) => raw_content[body_start..].to_string(),
        None => raw_content.to_string(),
    };
    SearchContent { body, tags }
}

pub struct SearchContent {
    pub body: String,
    pub tags: Vec<String>,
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

    #[test]
    fn test_strip_frontmatter_crlf_endings() {
        // CRLF line endings — must not miscount byte offsets
        let content = "---\r\ntags: [rust]\r\n---\r\nHello CRLF";
        let result = content_for_search(content);
        assert_eq!(result.body.trim(), "Hello CRLF");
        assert_eq!(result.tags, vec!["rust"]);
    }

    #[test]
    fn test_strip_frontmatter_empty_frontmatter_crlf() {
        // Empty frontmatter block with CRLF endings
        let content = "---\r\n---\r\nBody CRLF";
        let result = content_for_search(content);
        assert_eq!(result.body.trim(), "Body CRLF");
        assert!(result.tags.is_empty());
    }
}
