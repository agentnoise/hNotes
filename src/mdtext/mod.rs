//! Small markdown text edits shared by the MCP write tools and the §76
//! project log: find real headings (not in frontmatter or code), append text
//! at the end of a note or of one section, and add a dated log entry.

use chrono::NaiveDate;

/// §76 The build-log note in a project folder.
pub const PROJECT_LOG_NOTE: &str = "Log.md";

pub fn is_list_item(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with("- ") || t.starts_with("* ") || t.starts_with("+ ") || {
        let digits = t.chars().take_while(char::is_ascii_digit).count();
        digits > 0 && (t[digits..].starts_with(". ") || t[digits..].starts_with(") "))
    }
}

/// `(level, text)` of an ATX heading line.
pub fn heading_of(line: &str) -> Option<(usize, &str)> {
    let t = line.trim_start();
    let level = t.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let rest = &t[level..];
    if !rest.is_empty() && !rest.starts_with(' ') && !rest.starts_with('\t') {
        return None;
    }
    Some((level, rest.trim().trim_end_matches('#').trim()))
}

/// Indexes of lines that are real headings: not inside frontmatter or a
/// fenced code block.
pub fn heading_lines(lines: &[&str]) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut in_fence = false;
    let mut start = 0;
    if lines.first().map(|l| l.trim_end()) == Some("---") {
        if let Some(end) = lines.iter().skip(1).position(|l| l.trim_end() == "---") {
            start = end + 2;
        }
    }
    for (i, line) in lines.iter().enumerate().skip(start) {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if !in_fence {
            if let Some((level, text)) = heading_of(line) {
                out.push((i, level, text.to_string()));
            }
        }
    }
    out
}

/// Add `text` at the end of the note, or of the section under `heading`.
/// List items follow a list directly; anything else gets a blank line first.
pub fn append_text(content: &str, text: &str, heading: Option<&str>) -> Result<String, String> {
    let text = text.trim_matches('\n');
    if text.trim().is_empty() {
        return Err("Nothing to add: text is empty".into());
    }
    let lines: Vec<&str> = content.lines().collect();
    let (insert_after, section_end) = match heading {
        None => (lines.len(), lines.len()),
        Some(h) => {
            let heads = heading_lines(&lines);
            let want = h.trim().trim_start_matches('#').trim();
            let (idx, level, _) = heads
                .iter()
                .find(|(_, _, t)| t.eq_ignore_ascii_case(want))
                .ok_or_else(|| {
                    let names: Vec<&str> = heads.iter().map(|(_, _, t)| t.as_str()).collect();
                    if names.is_empty() {
                        format!("No heading \"{want}\" in this note (it has no headings)")
                    } else {
                        format!("No heading \"{want}\". Headings: {}", names.join(", "))
                    }
                })?;
            let end = heads
                .iter()
                .find(|(i, l, _)| i > idx && l <= level)
                .map_or(lines.len(), |(i, _, _)| *i);
            (end, end)
        }
    };
    // Last non-blank line before the insertion point (but not above the heading).
    let mut last = insert_after;
    while last > 0 && lines[last - 1].trim().is_empty() {
        last -= 1;
    }
    let mut out: Vec<String> = lines[..last].iter().map(|s| s.to_string()).collect();
    let first_new = text.lines().next().unwrap_or("");
    let joins_list = last > 0 && is_list_item(lines[last - 1]) && is_list_item(first_new);
    let after_heading = last > 0 && heading_of(lines[last - 1]).is_some();
    if last > 0 && !joins_list && !(after_heading && heading.is_some()) {
        out.push(String::new());
    }
    out.extend(text.lines().map(str::to_string));
    if section_end < lines.len() {
        out.push(String::new());
        out.extend(lines[section_end..].iter().map(|s| s.to_string()));
    }
    let mut s = out.join("\n");
    s.push('\n');
    Ok(s)
}

/// §76 Add `entry` to a project log under a `## YYYY-MM-DD` heading.
///
/// A note with that day's heading gets the entry at the end of the section.
/// Otherwise a new heading is added, before the first later dated heading
/// (so a log kept oldest first stays in order) or at the end. An empty
/// `content` starts the log with a `# <title> log` heading.
pub fn add_log_entry(content: &str, title: &str, date: NaiveDate, entry: &str) -> Result<String, String> {
    let day = date.format("%Y-%m-%d").to_string();
    let entry = entry.trim_matches('\n');
    if entry.trim().is_empty() {
        return Err("Nothing to log: the text is empty".into());
    }
    if content.trim().is_empty() {
        return Ok(format!("# {title} log\n\n## {day}\n\n{entry}\n"));
    }
    let lines: Vec<&str> = content.lines().collect();
    let heads = heading_lines(&lines);
    let dated = |t: &str| NaiveDate::parse_from_str(t.trim(), "%Y-%m-%d").ok();
    if heads.iter().any(|(_, _, t)| dated(t) == Some(date)) {
        return append_text(content, entry, Some(&day));
    }
    let section = format!("## {day}\n\n{entry}");
    match heads.iter().find(|(_, _, t)| dated(t).is_some_and(|d| d > date)) {
        Some((i, _, _)) => {
            let mut out: Vec<String> = lines[..*i].iter().map(|s| s.to_string()).collect();
            while out.last().is_some_and(|l| l.trim().is_empty()) {
                out.pop();
            }
            if !out.is_empty() {
                out.push(String::new());
            }
            out.push(section);
            out.push(String::new());
            out.extend(lines[*i..].iter().map(|s| s.to_string()));
            let mut s = out.join("\n");
            s.push('\n');
            Ok(s)
        }
        None => append_text(content, &section, None),
    }
}

/// The entry text with a link back to where it came from: ` (from [[link]])`
/// on its last line, or on a line of its own after a code block, table or
/// list.
pub fn entry_with_source(text: &str, source: Option<&str>) -> String {
    let text = text.trim_matches('\n').trim_end();
    let Some(source) = source else { return text.to_string() };
    let target = source.strip_suffix(".md").unwrap_or(source);
    let name = target.rsplit('/').next().unwrap_or(target);
    let link = format!("(from [[{target}|{name}]])");
    let last = text.lines().last().unwrap_or("").trim_start();
    let own_line = last.starts_with("```") || last.starts_with("~~~") || last.starts_with('|') || heading_of(last).is_some();
    if own_line {
        format!("{text}\n\n{link}")
    } else {
        format!("{text} {link}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn starts_a_log() {
        assert_eq!(
            add_log_entry("", "Lamp", d("2026-12-18"), "Glued the base.").unwrap(),
            "# Lamp log\n\n## 2026-12-18\n\nGlued the base.\n"
        );
        assert!(add_log_entry("", "Lamp", d("2026-12-18"), "  \n").is_err());
    }

    #[test]
    fn same_day_joins_its_section() {
        let md = "# Lamp log\n\n## 2026-12-17\n\nCut parts.\n\n## 2026-12-18\n\nGlued.\n";
        assert_eq!(
            add_log_entry(md, "Lamp", d("2026-12-17"), "Sanded.").unwrap(),
            "# Lamp log\n\n## 2026-12-17\n\nCut parts.\n\nSanded.\n\n## 2026-12-18\n\nGlued.\n"
        );
    }

    #[test]
    fn new_days_go_in_date_order() {
        let md = "# Lamp log\n\n## 2026-12-10\n\nA.\n\n## 2026-12-20\n\nC.\n";
        assert_eq!(
            add_log_entry(md, "Lamp", d("2026-12-15"), "B.").unwrap(),
            "# Lamp log\n\n## 2026-12-10\n\nA.\n\n## 2026-12-15\n\nB.\n\n## 2026-12-20\n\nC.\n"
        );
        assert_eq!(
            add_log_entry(md, "Lamp", d("2026-12-21"), "D.").unwrap(),
            "# Lamp log\n\n## 2026-12-10\n\nA.\n\n## 2026-12-20\n\nC.\n\n## 2026-12-21\n\nD.\n"
        );
        // A hand-written log with no dated headings: the day goes at the end.
        assert_eq!(add_log_entry("Notes.\n", "Lamp", d("2026-12-21"), "D.").unwrap(), "Notes.\n\n## 2026-12-21\n\nD.\n");
    }

    #[test]
    fn source_link() {
        let src = Some("Journal/daily/2026/12/2026-12-18.md");
        assert_eq!(
            entry_with_source("Glued.\n", src),
            "Glued. (from [[Journal/daily/2026/12/2026-12-18|2026-12-18]])"
        );
        assert_eq!(
            entry_with_source("```\ng-code\n```", src),
            "```\ng-code\n```\n\n(from [[Journal/daily/2026/12/2026-12-18|2026-12-18]])"
        );
        assert_eq!(entry_with_source("Glued.", None), "Glued.");
    }
}
