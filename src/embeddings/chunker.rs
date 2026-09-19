//! §51 — heading-aware chunking of a markdown note into embeddable segments.
//!
//! Strategy: split on `##`/`###` heading boundaries first, then fall back to a
//! ~512-"token" size cap with ~64-token overlap for oversized sections. We
//! approximate a token as a whitespace-delimited word (good enough for chunk
//! sizing; the embedding model does the real tokenization). Frontmatter + tags
//! are folded into chunk 0 so a note's metadata is always searchable.

/// Approximate tokens-per-chunk cap before we split a section further.
const MAX_TOKENS: usize = 512;
/// Word overlap carried between sub-chunks of an oversized section.
const OVERLAP_TOKENS: usize = 64;

/// One embeddable piece of a note.
#[derive(Debug, Clone, PartialEq)]
pub struct Chunk {
    pub index: usize,
    pub text: String,
}

/// Split `content` (raw note text, frontmatter included) into ordered chunks.
///
/// `tags` are the note's frontmatter tags; they're prepended to chunk 0 so a
/// tag-only match still surfaces the note.
pub fn chunk_note(content: &str, tags: &[String]) -> Vec<Chunk> {
    let (frontmatter, body) = split_frontmatter(content);

    // Heading-aware sections: a new section starts at every `## ` / `### ` line.
    let sections = split_by_headings(body);

    // Size-cap each section, flattening into a flat list of text pieces.
    let mut pieces: Vec<String> = Vec::new();
    for section in sections {
        let trimmed = section.trim();
        if trimmed.is_empty() {
            continue;
        }
        for sub in split_by_size(trimmed) {
            pieces.push(sub);
        }
    }

    // Fold frontmatter + tags into chunk 0 (its metadata preamble).
    let mut preamble = String::new();
    if !tags.is_empty() {
        preamble.push_str("tags: ");
        preamble.push_str(&tags.join(", "));
        preamble.push('\n');
    }
    if let Some(fm) = frontmatter {
        let fm = fm.trim();
        if !fm.is_empty() {
            preamble.push_str(fm);
            preamble.push('\n');
        }
    }
    if !preamble.is_empty() {
        if let Some(first) = pieces.first_mut() {
            *first = format!("{}\n{}", preamble.trim_end(), first);
        } else {
            // Note is only frontmatter/tags with no body.
            pieces.push(preamble.trim_end().to_string());
        }
    }

    pieces
        .into_iter()
        .enumerate()
        .map(|(index, text)| Chunk { index, text })
        .collect()
}

/// Separate a leading `---\n...\n---` YAML frontmatter block from the body.
/// Returns `(Some(frontmatter_inner), body)` when present, else `(None, all)`.
fn split_frontmatter(content: &str) -> (Option<&str>, &str) {
    let rest = match content.strip_prefix("---\n") {
        Some(r) => r,
        None => return (None, content),
    };
    // Find the closing delimiter line.
    if let Some(end) = find_closing_fence(rest) {
        let fm = &rest[..end];
        // Skip past the closing `---` line.
        let after = &rest[end..];
        let body = after
            .strip_prefix("---\n")
            .or_else(|| after.strip_prefix("---"))
            .unwrap_or(after);
        (Some(fm), body)
    } else {
        (None, content)
    }
}

/// Byte offset in `s` of the start of the closing `---` fence line, if any.
fn find_closing_fence(s: &str) -> Option<usize> {
    let mut offset = 0;
    for line in s.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\n', '\r']);
        if trimmed == "---" {
            return Some(offset);
        }
        offset += line.len();
    }
    None
}

/// Group lines into sections that each begin at an `## ` or `### ` heading.
/// The text before the first heading is its own leading section.
fn split_by_headings(body: &str) -> Vec<String> {
    let mut sections: Vec<String> = Vec::new();
    let mut current = String::new();
    for line in body.lines() {
        if is_h2_or_h3(line) && !current.trim().is_empty() {
            sections.push(std::mem::take(&mut current));
        }
        current.push_str(line);
        current.push('\n');
    }
    if !current.trim().is_empty() {
        sections.push(current);
    }
    sections
}

fn is_h2_or_h3(line: &str) -> bool {
    line.starts_with("## ") || line.starts_with("### ")
}

/// Split a section into ~MAX_TOKENS word windows with OVERLAP_TOKENS overlap.
/// Sections at or under the cap pass through as a single piece.
fn split_by_size(section: &str) -> Vec<String> {
    let words: Vec<&str> = section.split_whitespace().collect();
    if words.len() <= MAX_TOKENS {
        return vec![section.trim().to_string()];
    }
    let mut out = Vec::new();
    let step = MAX_TOKENS - OVERLAP_TOKENS;
    let mut start = 0;
    while start < words.len() {
        let end = (start + MAX_TOKENS).min(words.len());
        out.push(words[start..end].join(" "));
        if end == words.len() {
            break;
        }
        start += step;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_on_h2_headings() {
        let content = "intro para\n\n## Section A\nalpha\n\n## Section B\nbeta\n";
        let chunks = chunk_note(content, &[]);
        assert_eq!(chunks.len(), 3); // intro, Section A, Section B
        assert!(chunks[0].text.contains("intro"));
        assert!(chunks[1].text.contains("Section A"));
        assert!(chunks[2].text.contains("Section B"));
        // indices are sequential from 0
        assert_eq!(chunks[2].index, 2);
    }

    #[test]
    fn folds_tags_and_frontmatter_into_chunk_zero() {
        let content = "---\ntitle: My Note\n---\nbody text here\n";
        let chunks = chunk_note(content, &["rust".into(), "notes".into()]);
        assert!(chunks[0].text.contains("tags: rust, notes"));
        assert!(chunks[0].text.contains("title: My Note"));
        assert!(chunks[0].text.contains("body text here"));
    }

    #[test]
    fn frontmatter_only_note_still_yields_a_chunk() {
        let content = "---\ntitle: Only Meta\n---\n";
        let chunks = chunk_note(content, &["x".into()]);
        assert_eq!(chunks.len(), 1);
        assert!(chunks[0].text.contains("tags: x"));
        assert!(chunks[0].text.contains("Only Meta"));
    }

    #[test]
    fn oversized_section_splits_with_overlap() {
        // 1200 words → chunks of 512 with 64 overlap → 512, then step 448.
        let big = (0..1200).map(|i| format!("w{i}")).collect::<Vec<_>>().join(" ");
        let chunks = chunk_note(&big, &[]);
        assert!(chunks.len() >= 2, "should split into multiple pieces");
        // Overlap: last words of chunk 0 reappear at the start of chunk 1.
        let c0_words: Vec<&str> = chunks[0].text.split_whitespace().collect();
        let c1_words: Vec<&str> = chunks[1].text.split_whitespace().collect();
        assert_eq!(c0_words.len(), MAX_TOKENS);
        assert_eq!(c1_words[0], c0_words[MAX_TOKENS - OVERLAP_TOKENS]);
    }

    #[test]
    fn empty_note_yields_no_chunks() {
        assert!(chunk_note("", &[]).is_empty());
        assert!(chunk_note("   \n  \n", &[]).is_empty());
    }
}
