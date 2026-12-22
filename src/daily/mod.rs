//! Daily notes keyed by date (§75).
//!
//! Daily notes pile up under several naming styles: `2025-06-18`,
//! `6-18-2025`, `06-18-2025`, and a day *folder* holding a note of the same
//! name (plus, say, that day's Task database). This module reads a date out of
//! each, so the Journal page can list them by day, and plans a tidy that
//! renames them all to the workspace's daily-note format.
//!
//! - Names: `YYYY-M-D`, or `M-D-YYYY` (US order; `D-M-YYYY` only when the
//!   first number can't be a month). `-`, `_` and `.` all separate.
//! - Folders: a `YYYY` path segment, and a month segment after it, are a
//!   hint. When the name's year disagrees with the folder's (a typo like
//!   `6-9-205`, or `10-28-2026` filed under `2025/10`), the folder wins and
//!   the note is flagged, so the tidy leaves it unticked for the user.
//! - Month and year pages (`04.md`, `2025.md`) and notes without a date-like
//!   name are not daily notes and are left out.
//!
//! Pure apart from [`scan`], which walks the folder.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io;
use std::path::Path;

use chrono::{Datelike, NaiveDate};
use serde::Serialize;

/// One daily note.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DailyNote {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// The note (`.md`), workspace-relative.
    pub path: String,
    /// The day folder holding the note, when it is one (`…/6-12-2025`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// Why the date might be wrong; such notes are not ticked in a tidy.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flag: Option<String>,
}

/// A note whose name looks like a date but can't be read as one.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Unreadable {
    pub path: String,
    pub reason: String,
}

/// The year and month a note is filed under, from its folders.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Hint {
    pub year: Option<i32>,
    pub month: Option<u32>,
}

impl Hint {
    /// From the folder segments between the daily folder and the note.
    pub fn from_segments<'a>(segments: impl IntoIterator<Item = &'a str>) -> Self {
        let mut hint = Hint::default();
        for s in segments {
            if s.len() == 4 && s.chars().all(|c| c.is_ascii_digit()) {
                hint.year = s.parse().ok();
                hint.month = None;
            } else if hint.year.is_some() && hint.month.is_none() && (1..=2).contains(&s.len()) {
                hint.month = s.parse().ok().filter(|m| (1..=12).contains(m));
            }
        }
        hint
    }
}

/// Split a name into its three numeric parts, or `None` when it isn't shaped
/// like a date at all.
fn parts(name: &str) -> Option<[&str; 3]> {
    let p: Vec<&str> = name.split(['-', '_', '.']).collect();
    if p.len() != 3 || p.iter().any(|s| s.is_empty() || s.len() > 4 || !s.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    Some([p[0], p[1], p[2]])
}

/// Read a date from a daily note's name. `Ok(None)` = not a daily note;
/// `Err` = looks like a date but isn't one.
pub fn parse_day(name: &str, hint: Hint) -> Result<Option<(NaiveDate, Option<String>)>, String> {
    let Some([a, b, c]) = parts(name) else { return Ok(None) };
    let n = |s: &str| s.parse::<u32>().unwrap_or(0);
    let ymd = |y: i32, m: u32, d: u32| NaiveDate::from_ymd_opt(y, m, d);
    let (named_year, date) = if a.len() == 4 {
        (Some(n(a) as i32), ymd(n(a) as i32, n(b), n(c)))
    } else {
        let year = (c.len() == 4).then(|| n(c) as i32);
        let in_year = |y: i32| ymd(y, n(a), n(b)).or_else(|| ymd(y, n(b), n(a)));
        match (year, hint.year) {
            (Some(y), _) => (Some(y), in_year(y)),
            // `6-9-205`: no usable year in the name; take the folder's.
            (None, Some(hy)) => (None, in_year(hy)),
            (None, None) => return Err(format!("\"{c}\" isn't a year")),
        }
    };
    let Some(date) = date else {
        return Err("not a real date".into());
    };
    match hint.year {
        Some(hy) if named_year != Some(hy) && hint.month.is_none_or(|hm| hm == date.month()) => {
            let Some(fixed) = date.with_year(hy) else { return Err("not a real date".into()) };
            let said = match named_year {
                Some(y) => format!("the name says {y}"),
                None => format!("\"{c}\" in the name isn't a year"),
            };
            Ok(Some((fixed, Some(format!("{said}; it's filed under {hy}, so {fixed} is used")))))
        }
        _ => Ok(Some((date, None))),
    }
}

/// Every daily note under `folder` (workspace-relative; `""` = the whole
/// workspace), newest first, plus names that look like dates but aren't.
/// Hidden entries are skipped, as in the file tree.
pub fn scan(root: &Path, folder: &str) -> io::Result<(Vec<DailyNote>, Vec<Unreadable>)> {
    let folder = folder.trim_matches('/');
    let canonical = crate::storage::path_util::canonicalize(root)?;
    let base = if folder.is_empty() { canonical.clone() } else { crate::storage::path_util::PathUtil::sanitize_path(&canonical, folder)? };
    if !base.is_dir() {
        return Ok((vec![], vec![]));
    }
    let mut files: Vec<String> = Vec::new();
    let _ = crate::storage::helpers::walk_workspace(&base, &canonical, |abs, rel, _| {
        if abs.extension().and_then(|e| e.to_str()) == Some("md") {
            files.push(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"));
        }
        std::ops::ControlFlow::Continue(())
    })?;
    let prefix_len = if folder.is_empty() { 0 } else { folder.split('/').count() };
    let mut notes = Vec::new();
    let mut unreadable = Vec::new();
    for path in files {
        let segs: Vec<&str> = path.split('/').collect();
        let stem = segs[segs.len() - 1].trim_end_matches(".md");
        let dirs = &segs[prefix_len.min(segs.len() - 1)..segs.len() - 1];
        let is_day_folder = dirs.last() == Some(&stem);
        let hint_dirs = if is_day_folder { &dirs[..dirs.len() - 1] } else { dirs };
        let hint = Hint::from_segments(hint_dirs.iter().copied());
        match parse_day(stem, hint) {
            Ok(Some((date, flag))) => notes.push(DailyNote {
                date: date.format("%Y-%m-%d").to_string(),
                folder: is_day_folder.then(|| segs[..segs.len() - 1].join("/")),
                path,
                flag,
            }),
            Ok(None) => {}
            Err(reason) => unreadable.push(Unreadable { path, reason }),
        }
    }
    notes.sort_by(|a, b| b.date.cmp(&a.date).then(a.path.cmp(&b.path)));
    Ok((notes, unreadable))
}

/// A note's name for `date` in a daily-note format (`YYYY`, `MM`, `DD`;
/// `/` makes folders). `Err` when the format can't name one day uniquely.
pub fn format_day(format: &str, date: NaiveDate) -> Result<String, String> {
    if !(format.contains("YYYY") && format.contains("MM") && format.contains("DD")) {
        return Err("The date format needs YYYY, MM and DD to rename daily notes".into());
    }
    if format.contains("HH") || format.contains("mm") {
        return Err("The date format has a time (HH or mm) in it; daily notes need a date only".into());
    }
    Ok(format
        .replace("YYYY", &format!("{:04}", date.year()))
        .replace("MM", &format!("{:02}", date.month()))
        .replace("DD", &format!("{:02}", date.day())))
}

/// One rename in a tidy.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Move {
    pub date: String,
    /// What moves: the note, or the day folder that holds it.
    pub from: String,
    pub to: String,
    /// The note's path before and after (same as from/to for a note).
    pub note_from: String,
    pub note_to: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TidyPlan {
    pub moves: Vec<Move>,
    /// Daily notes already named by the format.
    pub tidy: usize,
    pub skipped: Vec<Unreadable>,
}

/// What renaming every daily note under `folder` to `format` would do.
/// Nothing is overwritten: a note whose new name is taken (by a file, or an
/// earlier note of the same day) is skipped with the reason.
pub fn plan(root: &Path, folder: &str, format: &str) -> Result<TidyPlan, String> {
    let folder = folder.trim_matches('/');
    let (mut notes, unreadable) = scan(root, folder).map_err(|e| e.to_string())?;
    notes.reverse(); // oldest first, so the first note of a day keeps it
    let mut skipped = unreadable;
    let mut moves = Vec::new();
    let mut taken: HashSet<String> = HashSet::new();
    let mut tidy = 0;
    for n in notes {
        let date = NaiveDate::parse_from_str(&n.date, "%Y-%m-%d").map_err(|e| e.to_string())?;
        let name = format_day(format, date)?;
        let note_to = if folder.is_empty() { format!("{name}.md") } else { format!("{folder}/{name}.md") };
        let (from, to) = match &n.folder {
            Some(dir) => (dir.clone(), note_to.trim_end_matches(".md").to_string()),
            None => (n.path.clone(), note_to.clone()),
        };
        let note_to = match &n.folder {
            Some(_) => format!("{to}/{}.md", to.rsplit('/').next().unwrap_or(&to)),
            None => note_to,
        };
        if from == to {
            tidy += 1;
            taken.insert(to.to_lowercase());
            continue;
        }
        if taken.contains(&to.to_lowercase()) || root.join(&to).exists() || root.join(format!("{to}.md")).exists() {
            skipped.push(Unreadable { path: n.path, reason: format!("{to} is already taken (another note for {})", n.date) });
            continue;
        }
        taken.insert(to.to_lowercase());
        moves.push(Move { date: n.date, from, to, note_from: n.path, note_to, flag: n.flag });
    }
    moves.sort_by(|a, b| b.date.cmp(&a.date));
    skipped.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(TidyPlan { moves, tidy, skipped })
}

/// Point `[[links]]` at renamed notes. `paths` maps old to new note paths
/// (without `.md`); `names` maps old to new bare names, for names no other
/// file shares. A link keeps its style: by path, or by name; `.md`, `|alias`
/// and `#section` are kept. Returns the new text, or `None` when unchanged.
pub fn rewrite_links(content: &str, paths: &HashMap<String, String>, names: &HashMap<String, String>) -> Option<String> {
    let mut out = String::with_capacity(content.len());
    let mut rest = content;
    let mut changed = false;
    while let Some(start) = rest.find("[[") {
        out.push_str(&rest[..start + 2]);
        rest = &rest[start + 2..];
        let Some(end) = rest.find("]]") else { break };
        let inner = &rest[..end];
        let split = inner.find(['|', '#']).unwrap_or(inner.len());
        let (target, tail) = inner.split_at(split);
        let (bare, ext) = match target.strip_suffix(".md") {
            Some(b) => (b, ".md"),
            None => (target, ""),
        };
        let new = paths.get(bare).or_else(|| (!bare.contains('/')).then(|| names.get(bare)).flatten());
        match new {
            Some(n) if !inner.contains('\n') => {
                out.push_str(n);
                out.push_str(ext);
                out.push_str(tail);
                changed = true;
            }
            _ => out.push_str(inner),
        }
        out.push_str("]]");
        rest = &rest[end + 2..];
    }
    out.push_str(rest);
    changed.then_some(out)
}

/// The link maps for a set of renames (note paths with `.md`): paths always,
/// bare names only when no other note in `all_names` shares the old name.
pub fn link_maps(renames: &[(String, String)], all_names: &BTreeMap<String, usize>) -> (HashMap<String, String>, HashMap<String, String>) {
    let stem = |p: &str| p.trim_end_matches(".md").rsplit('/').next().unwrap_or("").to_string();
    let mut paths = HashMap::new();
    let mut names = HashMap::new();
    for (old, new) in renames {
        paths.insert(old.trim_end_matches(".md").to_string(), new.trim_end_matches(".md").to_string());
        if all_names.get(&stem(old)).copied().unwrap_or(0) <= 1 {
            names.insert(stem(old), stem(new));
        }
    }
    (paths, names)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }
    fn hint(y: i32, m: u32) -> Hint {
        Hint { year: Some(y), month: Some(m) }
    }

    #[test]
    fn reads_every_naming_style() {
        let h = hint(2025, 6);
        assert_eq!(parse_day("2025-06-18", h), Ok(Some((d("2025-06-18"), None))));
        assert_eq!(parse_day("6-2-2025", h), Ok(Some((d("2025-06-02"), None))));
        assert_eq!(parse_day("06-02-2025", h), Ok(Some((d("2025-06-02"), None))));
        assert_eq!(parse_day("4-17-2025", Hint::default()), Ok(Some((d("2025-04-17"), None))));
        // Day first only when the first number can't be a month.
        assert_eq!(parse_day("18-06-2025", h), Ok(Some((d("2025-06-18"), None))));
        // Not daily notes.
        assert_eq!(parse_day("06", h), Ok(None));
        assert_eq!(parse_day("2025", h), Ok(None));
        assert_eq!(parse_day("Stream", h), Ok(None));
        assert!(parse_day("2-30-2026", Hint::default()).is_err());
    }

    #[test]
    fn the_folder_fixes_a_wrong_or_missing_year() {
        let (date, flag) = parse_day("6-9-205", hint(2025, 6)).unwrap().unwrap();
        assert_eq!(date, d("2025-06-09"));
        assert!(flag.unwrap().contains("\"205\" in the name isn't a year"));
        let (date, flag) = parse_day("10-28-2026", hint(2025, 10)).unwrap().unwrap();
        assert_eq!(date, d("2025-10-28"));
        assert!(flag.unwrap().contains("the name says 2026"));
        // A month that disagrees too: trust the name, no flag.
        assert_eq!(parse_day("10-28-2026", hint(2025, 3)), Ok(Some((d("2026-10-28"), None))));
        assert!(parse_day("6-9-205", Hint::default()).is_err());
    }

    #[test]
    fn hints_come_from_year_and_month_folders() {
        assert_eq!(Hint::from_segments(["2025", "06"]), hint(2025, 6));
        assert_eq!(Hint::from_segments(["2025"]), Hint { year: Some(2025), month: None });
        assert_eq!(Hint::from_segments(["notes", "x"]), Hint::default());
    }

    #[test]
    fn formats_a_day() {
        assert_eq!(format_day("YYYY/MM/YYYY-MM-DD", d("2025-06-02")).unwrap(), "2025/06/2025-06-02");
        assert!(format_day("YYYY-MM", d("2025-06-02")).is_err());
        assert!(format_day("YYYY-MM-DD HH:mm", d("2025-06-02")).is_err());
    }

    fn vault() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let j = dir.path().join("Journal/daily note");
        for p in [
            "2025/04/04.md",
            "2025/04/4-3-2025.md",
            "2025/06/6-9-205/6-9-205.md",
            "2025/06/2025-06-18/2025-06-18.md",
            "2025/06/06-02-2025.md",
            "2025/06/6-2-2025.md",
            "2025/10/10-28-2026.md",
            "2026/12/2026-12-02.md",
            "2026/12/2-30-2026.md",
            "Stream.md",
        ] {
            let f = j.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, "x").unwrap();
        }
        fs::write(j.join("2025/06/6-9-205/Task.hnotesdb"), "db").unwrap();
        dir
    }

    #[test]
    fn scans_newest_first() {
        let v = vault();
        let (notes, bad) = scan(v.path(), "Journal/daily note").unwrap();
        let dates: Vec<&str> = notes.iter().map(|n| n.date.as_str()).collect();
        assert_eq!(dates, ["2026-12-02", "2025-10-28", "2025-06-18", "2025-06-09", "2025-06-02", "2025-06-02", "2025-04-03"]);
        let day_folder = notes.iter().find(|n| n.date == "2025-06-09").unwrap();
        assert_eq!(day_folder.folder.as_deref(), Some("Journal/daily note/2025/06/6-9-205"));
        assert!(day_folder.flag.is_some());
        assert_eq!(bad, vec![Unreadable { path: "Journal/daily note/2026/12/2-30-2026.md".into(), reason: "not a real date".into() }]);
    }

    #[test]
    fn plans_a_tidy_without_overwriting() {
        let v = vault();
        let p = plan(v.path(), "Journal/daily note", "YYYY/MM/YYYY-MM-DD").unwrap();
        assert_eq!(p.tidy, 2); // 2026-12-02 and the 2025-06-18 day folder
        let m: Vec<(&str, &str)> = p.moves.iter().map(|m| (m.from.as_str(), m.to.as_str())).collect();
        assert_eq!(
            m,
            [
                ("Journal/daily note/2025/10/10-28-2026.md", "Journal/daily note/2025/10/2025-10-28.md"),
                ("Journal/daily note/2025/06/2025-06-18", "Journal/daily note/2025/06/2025-06-18"),
                ("Journal/daily note/2025/06/6-9-205", "Journal/daily note/2025/06/2025-06-09"),
                ("Journal/daily note/2025/06/6-2-2025.md", "Journal/daily note/2025/06/2025-06-02.md"),
                ("Journal/daily note/2025/04/4-3-2025.md", "Journal/daily note/2025/04/2025-04-03.md"),
            ][..]
                .iter()
                .filter(|(f, t)| f != t)
                .copied()
                .collect::<Vec<_>>()
        );
        let folder_move = p.moves.iter().find(|m| m.date == "2025-06-09").unwrap();
        assert_eq!(folder_move.note_to, "Journal/daily note/2025/06/2025-06-09/2025-06-09.md");
        // Two notes for 2025-06-02: the second is skipped.
        assert!(p.skipped.iter().any(|s| s.path.ends_with("/06-02-2025.md") && s.reason.contains("already taken")));
        assert!(p.skipped.iter().any(|s| s.path.ends_with("2-30-2026.md")));
    }

    #[test]
    fn rewrites_links_in_their_own_style() {
        let renames = vec![("J/2025/04/4-3-2025.md".to_string(), "J/2025/04/2025-04-03.md".to_string())];
        let mut all = BTreeMap::new();
        all.insert("4-3-2025".to_string(), 1);
        let (paths, names) = link_maps(&renames, &all);
        let text = "See [[4-3-2025]], [[J/2025/04/4-3-2025.md|that day]], [[4-3-2025#Plans]] and [[Other]].";
        assert_eq!(
            rewrite_links(text, &paths, &names).unwrap(),
            "See [[2025-04-03]], [[J/2025/04/2025-04-03.md|that day]], [[2025-04-03#Plans]] and [[Other]]."
        );
        assert_eq!(rewrite_links("No links [[Other]] [[", &paths, &names), None);
        // A name shared with another note is only rewritten by path.
        all.insert("4-3-2025".to_string(), 2);
        let (paths, names) = link_maps(&renames, &all);
        assert_eq!(rewrite_links("[[4-3-2025]]", &paths, &names), None);
    }
}
