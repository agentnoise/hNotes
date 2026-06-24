//! §53 Task extraction — pull `- [ ]` / `- [x]` checkbox lines out of markdown.
//!
//! Pure + line-based (no regex dependency). Each matching line becomes a
//! [`TaskRow`] carrying its 1-based source line number (for "go to source"),
//! the box state, and the trailing text. Nested/indented checkboxes are
//! flattened into separate rows; the text is taken verbatim after the box.

/// A single checkbox line extracted from a note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskRow {
    /// 1-based line number within the source note.
    pub line_number: usize,
    /// Task text after the `- [ ] ` / `- [x] ` marker.
    pub text: String,
    /// `true` for `[x]`/`[X]`, `false` for `[ ]`.
    pub done: bool,
}

/// Parse one line into `(done, text)` if it is a task-list item, else `None`.
/// Accepts `-` or `*` bullets, arbitrary leading indent, and any whitespace
/// between the bullet and the `[` box.
fn parse_task_line(line: &str) -> Option<(bool, String)> {
    let s = line.trim_start();
    let s = s.strip_prefix('-').or_else(|| s.strip_prefix('*'))?;
    let s = s.trim_start();
    let s = s.strip_prefix('[')?;
    let mut chars = s.chars();
    let done = match chars.next()? {
        ' ' => false,
        'x' | 'X' => true,
        _ => return None,
    };
    let s = chars.as_str().strip_prefix(']')?;
    // Require whitespace after the box, then non-empty text.
    if !s.starts_with(|c: char| c.is_whitespace()) {
        return None;
    }
    let text = s.trim().to_string();
    if text.is_empty() {
        return None;
    }
    Some((done, text))
}

/// Extract every checkbox line from `content`.
pub fn extract_tasks(content: &str) -> Vec<TaskRow> {
    content
        .lines()
        .enumerate()
        .filter_map(|(i, line)| {
            parse_task_line(line).map(|(done, text)| TaskRow {
                line_number: i + 1,
                text,
                done,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_open_and_done() {
        let md = "# Notes\n- [ ] write spec\nsome text\n- [x] ship it\n";
        let rows = extract_tasks(md);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0], TaskRow { line_number: 2, text: "write spec".into(), done: false });
        assert_eq!(rows[1], TaskRow { line_number: 4, text: "ship it".into(), done: true });
    }

    #[test]
    fn handles_indent_capital_x_and_star_bullets() {
        let rows = extract_tasks("  - [X] nested done\n* [ ] star bullet\n");
        assert_eq!(rows.len(), 2);
        assert!(rows[0].done);
        assert_eq!(rows[0].text, "nested done");
        assert!(!rows[1].done);
        assert_eq!(rows[1].text, "star bullet");
    }

    #[test]
    fn ignores_non_tasks_and_empty_text() {
        let md = "- regular bullet\n- [ ] \n- [z] bad box\n[ ] no bullet\n- [ ]nospace\n";
        assert!(extract_tasks(md).is_empty());
    }
}
