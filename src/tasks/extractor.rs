//! §53 Task extraction — pull `- [ ]` / `- [x]` checkbox lines out of markdown.
//!
//! Pure + line-based (no regex dependency). Each matching line becomes a
//! [`TaskRow`] carrying its 1-based source line number (for "go to source"),
//! the box state, and the trailing text. Nested/indented checkboxes are
//! flattened into separate rows; the text is taken verbatim after the box.
//! Lines in fenced code blocks don't count.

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

/// The fence a line opens or closes: its character, its length, and whether
/// anything follows it (then it can only open a block).
fn fence(line: &str) -> Option<(char, usize, bool)> {
    let s = line.trim();
    let c = s.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let rest = s.trim_start_matches(c);
    let len = s.len() - rest.len();
    // "```x```" on one line is inline code.
    (len >= 3 && !(c == '`' && rest.contains('`'))).then_some((c, len, !rest.is_empty()))
}

/// Extract every checkbox line from `content`.
pub fn extract_tasks(content: &str) -> Vec<TaskRow> {
    let mut open: Option<(char, usize)> = None;
    content
        .lines()
        .enumerate()
        .filter(|(_, line)| {
            match (open, fence(line)) {
                (None, Some((c, len, _))) => open = Some((c, len)),
                (Some((oc, olen)), Some((c, len, false))) if c == oc && len >= olen => open = None,
                (None, None) => return true,
                _ => {}
            }
            false
        })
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
    fn skips_code_blocks() {
        let md = "- [ ] a\n```md\n- [ ] code\n```\n- [ ] b\n````\n```\n- [ ] code\n```\n````\n- [ ] c\n  ~~~\n  - [ ] code\n  ```\n  ~~~\n```inline```\n- [ ] d\n";
        let rows: Vec<_> = extract_tasks(md).into_iter().map(|r| (r.line_number, r.text)).collect();
        assert_eq!(rows, [(1, "a".into()), (5, "b".into()), (11, "c".into()), (17, "d".into())]);
    }

    #[test]
    fn ignores_non_tasks_and_empty_text() {
        let md = "- regular bullet\n- [ ] \n- [z] bad box\n[ ] no bullet\n- [ ]nospace\n";
        assert!(extract_tasks(md).is_empty());
    }
}
