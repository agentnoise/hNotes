//! Keep `[[links]]` pointing at the same file when files are renamed or moved.
//!
//! [`LinkIndex`] resolves a link target the way the app does (a port of
//! `resolveTargetPath` in `frontend/src/utils/wikilinkResolver.ts`: keep the
//! two in step). [`Rewriter`] holds the index from before and after a move: a
//! link that no longer reaches the file it reached before gets a new target,
//! in its own style where that still works (by name), else the full path.
//! [`LinkIndex::mention`] finds links to one file.

use std::collections::HashMap;

use sqlparser::dialect::SQLiteDialect;
use sqlparser::tokenizer::{Location, Token, Tokenizer};

use crate::storage::FileNode;

const KNOWN_EXTS: [&str; 4] = [".md", ".hnotesdb", ".whiteboard", ".wnote"];

/// `path` without a known hnotes extension, any letter case.
fn strip_ext(path: &str) -> &str {
    for ext in KNOWN_EXTS {
        if let Some(cut) = path.len().checked_sub(ext.len()) {
            if path.is_char_boundary(cut) && path[cut..].eq_ignore_ascii_case(ext) {
                return &path[..cut];
            }
        }
    }
    path
}

fn base_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

struct Folder {
    path: String,
    name_lower: String,
    /// The files below it: a range of `files`.
    start: usize,
    end: usize,
}

/// Every file links can reach, in the file tree's order (which decides
/// between files that share a name).
#[derive(Default)]
pub struct LinkIndex {
    files: Vec<String>,
    folders: Vec<Folder>,
    by_path: HashMap<String, usize>,
    by_name: HashMap<String, usize>,
    by_name_lower: HashMap<String, usize>,
    /// Files to look for links in: notes, folder pages, databases, and PDFs
    /// (their comments).
    sources: Vec<String>,
}

impl LinkIndex {
    pub fn new(tree: &[FileNode]) -> Self {
        let mut index = Self::default();
        index.add(tree);
        for (i, path) in index.files.iter().enumerate() {
            let bare = strip_ext(path);
            let name = base_name(bare);
            index.by_path.entry(path.clone()).or_insert(i);
            // `a` finds `a.md` or `a.hnotesdb`, whichever comes first.
            let first = index.by_path.entry(bare.to_string()).or_insert(i);
            *first = i.min(*first);
            index.by_name.entry(name.to_string()).or_insert(i);
            index.by_name_lower.entry(name.to_lowercase()).or_insert(i);
        }
        index
    }

    fn add(&mut self, nodes: &[FileNode]) {
        for node in nodes {
            if node.is_dir {
                let at = self.folders.len();
                let start = self.files.len();
                self.folders.push(Folder {
                    path: node.path.clone(),
                    name_lower: node.name.to_lowercase(),
                    start,
                    end: start,
                });
                self.sources.extend(node.overview_path.clone());
                self.add(node.children.as_deref().unwrap_or_default());
                self.folders[at].end = self.files.len();
            } else {
                if node.path.ends_with(".md") || node.is_database || node.is_pdf {
                    self.sources.push(node.path.clone());
                }
                self.files.push(node.path.clone());
            }
        }
    }

    pub fn sources(&self) -> &[String] {
        &self.sources
    }

    /// The file a link target (no `|alias` or `#fragment`) opens.
    pub fn resolve(&self, target: &str) -> Option<&str> {
        let bare = strip_ext(target);
        let by_path = if bare == target {
            self.by_path.get(target)
        } else {
            // `a.md` also finds `a.hnotesdb` when there is no `a.md`: the app
            // compares both sides without their extension.
            match (self.by_path.get(target), self.by_path.get(bare)) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            }
        };
        by_path
            .or_else(|| self.by_name.get(target))
            .or_else(|| self.by_name_lower.get(&target.to_lowercase()))
            .copied()
            .or_else(|| self.resolve_in_folder(target))
            .map(|i| self.files[i].as_str())
    }

    /// The file at exactly `path`, with or without its extension.
    fn file_at(&self, path: &str) -> Option<&str> {
        self.by_path.get(path).map(|&i| self.files[i].as_str())
    }

    /// The first line in `markdown` that links to `file`, as plain text.
    pub fn mention(&self, markdown: &str, file: &str) -> Option<String> {
        if !markdown.contains("[[") {
            return None;
        }
        let mut found = None;
        let mut look = |link: Link| {
            if found.is_none() && self.resolve(split_target(link.inner).0) == Some(file) {
                found = Some(plain_line(link.line));
            }
            None
        };
        map_links(markdown, &mut look, &mut |_| None);
        found
    }

    /// Whether a database's note-link cell points at `file`.
    pub fn cell_links_to(&self, cell: &str, file: &str) -> bool {
        let value = cell.trim();
        let to = match cell_link(value) {
            Some(inner) => self.resolve(split_target(inner).0),
            None => self.file_at(value),
        };
        to == Some(file)
    }

    /// `Lamp/Notes`: the note below any folder of that name.
    fn resolve_in_folder(&self, target: &str) -> Option<usize> {
        let (folder, name) = target.rsplit_once('/')?;
        let (folder_lower, name_lower) = (folder.to_lowercase(), name.to_lowercase());
        self.folders
            .iter()
            .filter(|f| f.path == folder || f.name_lower == folder_lower)
            .find_map(|f| {
                let mut inside = f.start..f.end;
                let name_at = |i: usize| base_name(strip_ext(&self.files[i]));
                inside
                    .clone()
                    .find(|&i| name_at(i) == name)
                    .or_else(|| inside.find(|&i| name_at(i).to_lowercase() == name_lower))
            })
    }
}

/// Where a link stands, which limits what may be written there.
#[derive(Clone, Copy, PartialEq)]
enum Place {
    Text,
    /// In frontmatter, inside quotes or not.
    Yaml { quoted: bool },
}

pub struct Rewriter {
    before: LinkIndex,
    after: LinkIndex,
    /// Old and new path of each moved file or folder, in the order moved.
    moves: Vec<(String, String)>,
}

impl Rewriter {
    pub fn new(before: LinkIndex, after: LinkIndex, moves: Vec<(String, String)>) -> Self {
        let trim = |p: String| p.trim_matches('/').to_string();
        let moves = moves.into_iter().map(|(a, b)| (trim(a), trim(b))).collect();
        Self { before, after, moves }
    }

    /// Files that may hold links, at their new paths.
    pub fn sources(&self) -> &[String] {
        self.after.sources()
    }

    fn moved(&self, path: &str) -> String {
        let mut path = path.to_string();
        for (old, new) in &self.moves {
            if path == *old {
                path.clone_from(new);
            } else if let Some(rest) = path.strip_prefix(old.as_str()).filter(|r| r.starts_with('/')) {
                path = format!("{new}{rest}");
            }
        }
        path
    }

    /// What a link's target must become to keep reaching its file.
    fn retarget(&self, target: &str, place: Place) -> Retarget {
        let Some(old) = self.before.resolve(target) else { return Retarget::Keep };
        let goal = self.moved(old);
        if self.after.resolve(target) == Some(goal.as_str()) {
            return Retarget::Keep;
        }
        let bare = strip_ext(&goal);
        let ext = if strip_ext(target) == target { "" } else { &goal[bare.len()..] };
        let mut options = vec![format!("{bare}{ext}"), goal.clone()];
        if !target.contains('/') {
            options.insert(0, format!("{}{ext}", base_name(bare)));
        }
        options
            .into_iter()
            .find(|o| writable(o, place) && self.after.resolve(o) == Some(goal.as_str()))
            .map_or(Retarget::Broken, Retarget::New)
    }

    /// The text between `[[` and `]]`, with a new target if it needs one.
    fn new_inner(&self, inner: &str, place: Place, broken: &mut bool) -> Option<String> {
        let (target, tail) = split_target(inner);
        match self.retarget(target, place) {
            Retarget::Keep => None,
            Retarget::New(new) => Some(new + tail),
            Retarget::Broken => {
                *broken = true;
                None
            }
        }
    }

    /// `markdown` with its links, and the paths in its query blocks, brought
    /// up to date; `None` when none changed.
    /// `broken` is set when a link can't be made to work.
    pub fn rewrite_markdown(&self, markdown: &str, broken: &mut bool) -> Option<String> {
        if !markdown.contains("[[") && !markdown.contains("query") {
            return None;
        }
        map_links(markdown, &mut |link| self.new_inner(link.inner, link.place, broken), &mut |body| self.new_query(body))
    }

    /// A query block's lines (`from:`, `folder:`, `where: folder = …`, `sql:`)
    /// with moved paths replaced. Reads the block as `parseQueryFence` does
    /// (`frontend/src/utils/queryConfig.ts`): keep the two in step.
    fn new_query(&self, body: &str) -> Option<String> {
        let setting = |line: &'_ str| -> Option<(String, usize, usize)> {
            let colon = line.find(':')?;
            let key = line[..colon].trim_matches([' ', '\t', '>']).to_lowercase();
            let value = line[colon + 1..].trim();
            let start = line.len() - line[colon + 1..].trim_start().len();
            Some((key, start, start + value.len()))
        };
        // The last `from:` counts, as in the app's parser. Only these sources
        // have a `path` and `folder` of their own.
        let from = body.lines().filter_map(|l| setting(l).filter(|(k, s, e)| k == "from" && s < e).map(|(_, s, e)| &l[s..e])).next_back();
        let has_note_paths = from.is_some_and(|f| f == "notes" || f == "$tasks" || f.strip_suffix(".hnotesdb").unwrap_or(f) == ".hnotes/tasks");
        let mut out = String::with_capacity(body.len());
        let mut changed = false;
        // The lines of the SQL being read: the text before, in and after it.
        let mut sql: Option<Vec<(&str, &str, &str)>> = None;
        for line in body.split_inclusive('\n') {
            let text = line.trim_start_matches([' ', '\t', '>']);
            let start = line.len() - text.len();
            let text = text.trim_end();
            let word = text.trim_start_matches(|c: char| c.is_ascii_alphanumeric() || c == '_');
            let is_setting = word.len() < text.len() && word.trim_start().starts_with(':');
            if let Some(lines) = sql.as_mut().filter(|_| !is_setting) {
                // Blank lines and comments aren't part of it.
                let end = if text.starts_with('#') || text.starts_with("--") { start } else { start + text.len() };
                lines.push((&line[..start], &line[start..end], &line[end..]));
                continue;
            }
            changed |= self.push_sql(sql.take(), &mut out);
            if let Some((_, start, end)) = setting(line).filter(|(key, ..)| has_note_paths && key == "sql") {
                sql = Some(vec![(&line[..start], &line[start..end], &line[end..])]);
                continue;
            }
            let new = setting(line).and_then(|(key, start, end)| {
                let value = &line[start..end];
                let (new, start) = match key.as_str() {
                    "from" => (self.new_database(value)?, start),
                    "folder" => (self.new_folder(value)?, start),
                    "where" if has_note_paths => {
                        let (column, rest) = value.split_once('=')?;
                        let column = column.trim_end_matches('!').trim();
                        let old = rest.trim_start();
                        let new = match column {
                            "folder" => self.new_folder(old)?,
                            "path" => self.new_file(old)?,
                            _ => return None,
                        };
                        (new, end - old.len())
                    }
                    _ => return None,
                };
                Some(format!("{}{new}{}", &line[..start], &line[end..]))
            });
            changed |= new.is_some();
            out.push_str(new.as_deref().unwrap_or(line));
        }
        changed |= self.push_sql(sql, &mut out);
        changed.then_some(out)
    }

    fn push_sql(&self, lines: Option<Vec<(&str, &str, &str)>>, out: &mut String) -> bool {
        let Some(lines) = lines else { return false };
        let sql = lines.iter().map(|l| l.1).collect::<Vec<_>>().join("\n");
        let new = self.new_sql(&sql).filter(|new| new.split('\n').count() == lines.len());
        for ((before, _, after), text) in lines.iter().zip(new.as_ref().unwrap_or(&sql).split('\n')) {
            out.extend([*before, text, *after]);
        }
        new.is_some()
    }

    /// The new path of a database named in a query, with or without extension.
    fn new_database(&self, value: &str) -> Option<String> {
        const EXT: &str = ".hnotesdb";
        let bare = value.strip_suffix(EXT).unwrap_or(value);
        let old = self.before.files.iter().find(|f| f.strip_suffix(EXT) == Some(bare))?;
        let new = self.moved(old);
        if new == *old {
            return None;
        }
        // `from: notes` alone means every note, not a database of that name.
        let short = new.strip_suffix(EXT).filter(|s| value == bare && *s != "notes");
        Some(short.map(str::to_string).unwrap_or(new))
    }

    /// SQL with moved paths replaced. Only text compared with the
    /// `path` or `folder` column counts as a path (`=`, `!=`, `IS`, `IN`,
    /// `LIKE`, `GLOB`); all else stays as typed.
    fn new_sql(&self, sql: &str) -> Option<String> {
        let tokens = Tokenizer::new(&SQLiteDialect {}, sql).tokenize_with_location().ok()?;
        let tokens: Vec<_> = tokens.into_iter().filter(|t| !matches!(t.token, Token::Whitespace(_))).collect();
        let token = |i: usize| tokens.get(i).map(|t| &t.token);
        let is_word = |i: usize, word: &str| matches!(token(i), Some(Token::Word(w)) if w.quote_style.is_none() && w.value.eq_ignore_ascii_case(word));
        let is_equals = |i: usize| matches!(token(i), Some(Token::Eq | Token::DoubleEq | Token::Neq));
        // Part of a longer expression, such as `'Shop/' || name`.
        let is_joined = |from: usize, to: usize| {
            let concat = |i: usize| token(i) == Some(&Token::StringConcat);
            concat(to + 1) || (from > 0 && concat(from - 1))
        };

        // The strings to look at: token, column, and how it is compared.
        let mut found: Vec<(usize, bool, Compare)> = Vec::new();
        for i in 0..tokens.len() {
            let Some(Token::Word(word)) = token(i) else { continue };
            let is_folder = word.value.eq_ignore_ascii_case("folder");
            if !is_folder && !word.value.eq_ignore_ascii_case("path") {
                continue;
            }
            // `notes.path`
            let first = if i >= 2 && token(i - 1) == Some(&Token::Period) { i - 2 } else { i };
            if is_joined(first, i) {
                continue;
            }
            if first >= 2 && is_equals(first - 1) {
                found.push((first - 2, is_folder, Compare::Equal));
            }
            let mut at = i + 1;
            if is_equals(at) {
                found.push((at + 1, is_folder, Compare::Equal));
            } else if is_word(at, "is") {
                at += if is_word(at + 1, "not") { 2 } else { 1 };
                found.push((at, is_folder, Compare::Equal));
            } else {
                at += usize::from(is_word(at, "not"));
                if is_word(at, "in") && token(at + 1) == Some(&Token::LParen) {
                    at += 2;
                    while matches!(token(at), Some(Token::SingleQuotedString(_))) {
                        found.push((at, is_folder, Compare::Equal));
                        at += if token(at + 1) == Some(&Token::Comma) { 2 } else { 1 };
                    }
                } else if is_word(at, "like") && !is_word(at + 2, "escape") {
                    found.push((at + 1, is_folder, Compare::Pattern(&['%'])));
                } else if is_word(at, "glob") {
                    found.push((at + 1, is_folder, Compare::Pattern(&['*', '?', '['])));
                }
            }
        }
        found.sort_by_key(|f| f.0);
        found.dedup_by_key(|f| f.0);

        // Lines and columns count from 1, columns in characters.
        let byte = |at: Location| {
            let start: usize = sql.split_inclusive('\n').take(at.line as usize - 1).map(str::len).sum();
            sql[start..].char_indices().nth(at.column as usize - 1).map_or(sql.len(), |(i, _)| start + i)
        };
        let mut out = String::with_capacity(sql.len());
        let mut done = 0;
        for (i, is_folder, compare) in found {
            let Some(Token::SingleQuotedString(value)) = token(i) else { continue };
            if is_joined(i, i) {
                continue;
            }
            let exact = |v: &str| if is_folder { self.new_folder(v) } else { self.new_file(v) };
            let new = match compare {
                Compare::Pattern(wild) if value.contains(wild) => self.new_pattern(value, wild),
                Compare::Pattern(wild) => exact(value).filter(|n| !n.contains(wild)),
                Compare::Equal => exact(value),
            };
            let Some(new) = new else { continue };
            let span = tokens[i].span;
            out.push_str(&sql[done..byte(span.start)]);
            out.push_str(&format!("'{}'", new.replace('\'', "''")));
            done = byte(span.end);
        }
        out.push_str(&sql[done..]);
        (out != sql).then_some(out)
    }

    /// `Shop/Lamp/%`, or `Shop/Lamp%` when nothing else starts that way.
    fn new_pattern(&self, value: &str, wild: &[char]) -> Option<String> {
        let start = &value[..value.find(wild)?];
        let alone = |index: &LinkIndex, folder: &str| {
            let folder = folder.to_lowercase();
            let mut paths = index.files.iter().chain(index.folders.iter().map(|f| &f.path));
            !paths.any(|p| p.to_lowercase().strip_prefix(&folder).is_some_and(|rest| !rest.is_empty() && !rest.starts_with('/')))
        };
        let whole = || {
            let new = self.new_folder(start).filter(|_| !start.ends_with('/'))?;
            (alone(&self.before, start) && alone(&self.after, &new)).then_some((start, new))
        };
        let parent = || {
            let folder = start.rsplit_once('/')?.0;
            Some((folder, self.new_folder(folder)?))
        };
        let (old, new) = whole().or_else(parent)?;
        (!new.contains(wild)).then(|| new + &value[old.len()..])
    }

    fn new_file(&self, value: &str) -> Option<String> {
        let old = self.before.files.iter().find(|f| *f == value)?;
        Some(self.moved(old)).filter(|new| new != old)
    }

    fn new_folder(&self, value: &str) -> Option<String> {
        let old = value.trim_end_matches('/');
        self.before.folders.iter().find(|f| f.path == old)?;
        let new = self.moved(old);
        (new != old).then(|| new + &value[old.len()..])
    }

    /// A database's note-link cell: `[[a link]]`, or a plain path.
    pub fn rewrite_cell(&self, cell: &str, broken: &mut bool) -> Option<String> {
        let value = cell.trim();
        if let Some(inner) = cell_link(value) {
            return Some(format!("[[{}]]", self.new_inner(inner, Place::Text, broken)?));
        }
        let old = self.before.file_at(value)?;
        let new = self.moved(old);
        let new = if old == value { new } else { strip_ext(&new).to_string() };
        (new != value).then_some(new)
    }
}

/// How SQL compares a column with a string.
#[derive(Clone, Copy)]
enum Compare {
    Equal,
    /// With these wildcards.
    Pattern(&'static [char]),
}

enum Retarget {
    Keep,
    New(String),
    /// No link to the file's new path can be written there.
    Broken,
}

/// A `[[link]]` found in a note.
struct Link<'a> {
    inner: &'a str,
    line: &'a str,
    place: Place,
}

/// The target of a link, and the rest (`|alias`, `#fragment`).
fn split_target(inner: &str) -> (&str, &str) {
    let mut split = inner.find(['|', '#']).unwrap_or(inner.len());
    // In a table the alias is written `[[note\|alias]]`.
    if inner[split..].starts_with('|') && inner[..split].ends_with('\\') {
        split -= 1;
    }
    inner.split_at(split)
}

fn cell_link(value: &str) -> Option<&str> {
    value.strip_prefix("[[")?.strip_suffix("]]")
}

/// Call `f` for every link in `markdown`; what it returns replaces the text
/// inside the brackets. `None` when nothing was replaced. Links in code are
/// skipped: the app doesn't treat them as links. `query` gets the text of each
/// query block, and may replace it.
fn map_links(
    markdown: &str,
    f: &mut dyn FnMut(Link) -> Option<String>,
    query: &mut dyn FnMut(&str) -> Option<String>,
) -> Option<String> {
    let mut out = String::with_capacity(markdown.len());
    let mut changed = false;
    let mut in_yaml = false;
    let mut fence: Option<(char, usize)> = None;
    // Where the open query block's text starts in `out`.
    let mut query_from: Option<usize> = None;
    let mut end_query = |from: Option<usize>, out: &mut String| {
        let Some(from) = from else { return false };
        let Some(new) = query(&out[from..]) else { return false };
        out.truncate(from);
        out.push_str(&new);
        true
    };
    let has_yaml = {
        let mut lines = markdown.lines().map(str::trim_end);
        lines.next() == Some("---") && lines.any(|l| l == "---")
    };
    for (i, line) in markdown.split_inclusive('\n').enumerate() {
        if has_yaml && (i == 0 || in_yaml) {
            in_yaml = i == 0 || line.trim_end() != "---";
            changed |= map_line(line, true, &mut out, f);
            continue;
        }
        // A fence can sit in a quote or a list item.
        let text = line.trim_start_matches([' ', '\t', '>']);
        let text = text.strip_prefix("- ").or_else(|| text.strip_prefix("* ")).unwrap_or(text).trim();
        let mark = text.chars().next().unwrap_or(' ');
        let run = text.chars().take_while(|c| *c == mark).count();
        let is_fence = (mark == '`' || mark == '~') && run >= 3;
        match fence {
            Some((open, len)) => {
                if is_fence && mark == open && run >= len && text.len() == run {
                    fence = None;
                    changed |= end_query(query_from.take(), &mut out);
                }
                out.push_str(line);
            }
            None if is_fence && !(mark == '`' && text[run..].contains('`')) => {
                fence = Some((mark, run));
                out.push_str(line);
                query_from = (text[run..].trim() == "query").then_some(out.len());
            }
            None => changed |= map_line(line, false, &mut out, f),
        }
    }
    changed |= end_query(query_from, &mut out);
    changed.then_some(out)
}

fn map_line(line: &str, yaml: bool, out: &mut String, f: &mut dyn FnMut(Link) -> Option<String>) -> bool {
    let mut changed = false;
    let mut at = 0;
    while at < line.len() {
        let rest = &line[at..];
        let next = if yaml { rest.find("[[") } else { [rest.find("[["), rest.find('`')].into_iter().flatten().min() };
        let Some(skip) = next else { break };
        out.push_str(&rest[..skip]);
        at += skip;
        let rest = &line[at..];
        if rest.starts_with('`') {
            // Inline code runs to the next run of as many backticks.
            let run = rest.len() - rest.trim_start_matches('`').len();
            let len = code_end(&rest[run..], run).map_or(run, |end| run + end);
            out.push_str(&rest[..len]);
            at += len;
            continue;
        }
        let Some(end) = rest[2..].find("]]") else { break };
        let inner = &rest[2..2 + end];
        let place = if yaml { Place::Yaml { quoted: line[..at].contains(['"', '\'']) } } else { Place::Text };
        let new = f(Link { inner, line, place });
        changed |= new.is_some();
        out.push_str("[[");
        out.push_str(new.as_deref().unwrap_or(inner));
        out.push_str("]]");
        at += end + 4;
    }
    out.push_str(&line[at..]);
    changed
}

/// A line as shown in a list: no list, quote or heading marks, and links as
/// their label.
fn plain_line(line: &str) -> String {
    const MAX: usize = 200;
    let mut text = line.trim().trim_start_matches(['#', '>', '-', '*', '+', ' ']);
    for task in ["[ ] ", "[x] ", "[X] "] {
        text = text.strip_prefix(task).unwrap_or(text);
    }
    let mut out = String::new();
    while let Some((before, rest)) = text.split_once("[[") {
        let Some((inner, after)) = rest.split_once("]]") else { break };
        out.push_str(before);
        out.push_str(inner.split_once('|').map_or(inner, |(_, label)| label));
        text = after;
    }
    out.push_str(text);
    if out.chars().count() > MAX {
        out = out.chars().take(MAX).collect::<String>() + "…";
    }
    out
}

/// Just past the closing run of exactly `run` backticks.
fn code_end(text: &str, run: usize) -> Option<usize> {
    let mut at = 0;
    while let Some(i) = text[at..].find('`') {
        let start = at + i;
        let len = text[start..].len() - text[start..].trim_start_matches('`').len();
        at = start + len;
        if len == run {
            return Some(at);
        }
    }
    None
}

/// Whether a link to `target` can be written at `place` and read back.
fn writable(target: &str, place: Place) -> bool {
    let fits = match place {
        Place::Text => true,
        Place::Yaml { quoted: true } => !target.contains(['"', '\'', '\\']),
        Place::Yaml { quoted: false } => target.chars().all(|c| c.is_alphanumeric() || " -_/.".contains(c)),
    };
    fits && !target.contains(['|', '#', '\n']) && !target.contains("[[") && !target.contains(']')
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tree from file paths, ordered like the app's: folders first, by name.
    fn tree(paths: &[&str]) -> LinkIndex {
        let dir = tempfile::tempdir().unwrap();
        for p in paths {
            let f = dir.path().join(p);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, "").unwrap();
        }
        let storage = crate::storage::StorageEngine::new(dir.path().to_path_buf());
        LinkIndex::new(&storage.get_file_tree_at(dir.path()).unwrap())
    }

    /// Rename `old` to `new` among `paths`.
    fn renamed(paths: &[&str], old: &str, new: &str) -> Rewriter {
        let moved: Vec<String> = paths
            .iter()
            .map(|p| match p.strip_prefix(old) {
                Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{new}{rest}"),
                _ => p.to_string(),
            })
            .collect();
        let after: Vec<&str> = moved.iter().map(String::as_str).collect();
        Rewriter::new(tree(paths), tree(&after), vec![(old.into(), new.into())])
    }

    fn rewrite(r: &Rewriter, markdown: &str) -> Option<String> {
        r.rewrite_markdown(markdown, &mut false)
    }

    #[test]
    fn resolves_like_the_app() {
        let t = tree(&["Lamp/Notes.md", "Box/Notes.md", "Box/Parts.hnotesdb", "Notes.md", "manual.pdf"]);
        assert_eq!(t.resolve("Notes"), Some("Notes.md"), "an exact path beats a name");
        assert_eq!(t.resolve("lamp/notes"), Some("Lamp/Notes.md"));
        assert_eq!(t.resolve("parts"), Some("Box/Parts.hnotesdb"));
        assert_eq!(t.resolve("manual.pdf"), Some("manual.pdf"));
        assert_eq!(t.resolve("Nothing"), None);
        assert_eq!(tree(&["Lamp/Notes.md", "Box/Notes.md"]).resolve("Notes"), Some("Box/Notes.md"));
    }

    #[test]
    fn a_rename_updates_links_in_their_own_style() {
        let r = renamed(&["P/Lamp.md", "Other.md", "a.pdf"], "P/Lamp.md", "P/Desk lamp.md");
        let new = rewrite(&r, "[[Lamp]] [[lamp|it]] [[P/Lamp#Plan]] [[P/Lamp.md]] ![[Lamp]] [[Other]] [[Gone]]\r\n| [[Lamp\\|x]] |")
            .unwrap();
        assert_eq!(
            new,
            "[[Desk lamp]] [[Desk lamp|it]] [[P/Desk lamp#Plan]] [[P/Desk lamp.md]] ![[Desk lamp]] [[Other]] [[Gone]]\r\n| [[Desk lamp\\|x]] |"
        );
        assert_eq!(rewrite(&r, "[[Other]] and [[a.pdf#page=2]]"), None);
        let pdf = renamed(&["a.pdf"], "a.pdf", "Docs/b.pdf");
        assert_eq!(rewrite(&pdf, "[[a.pdf#page=2]]").unwrap(), "[[b.pdf#page=2]]");
    }

    #[test]
    fn a_move_only_touches_links_by_path() {
        let r = renamed(&["P/Lamp/Notes.md", "P/Lamp/Parts.hnotesdb"], "P/Lamp", "Archive/Lamp");
        assert_eq!(
            rewrite(&r, "[[Notes]] [[P/Lamp/Notes]] [[P/Lamp/Parts]] [[Lamp/Notes]]").unwrap(),
            "[[Notes]] [[Archive/Lamp/Notes]] [[Archive/Lamp/Parts]] [[Lamp/Notes]]"
        );
    }

    #[test]
    fn shared_names_keep_pointing_at_the_same_note() {
        // [[Notes]] means A/Notes, the first in the tree. Renamed, the other
        // one must not take its links over.
        let r = renamed(&["A/Notes.md", "B/Notes.md"], "A/Notes.md", "A/Plan.md");
        assert_eq!(rewrite(&r, "[[Notes]] [[B/Notes]]").unwrap(), "[[Plan]] [[B/Notes]]");
        // The new name is taken by a note earlier in the tree: use the path.
        let r = renamed(&["A/Plan.md", "B/Notes.md"], "B/Notes.md", "B/Plan.md");
        assert_eq!(rewrite(&r, "[[Notes]] [[Plan]]").unwrap(), "[[B/Plan]] [[Plan]]");
        // The renamed note would take over [[Plan]]: pin the old meaning.
        let r = renamed(&["A/Notes.md", "B/Plan.md"], "A/Notes.md", "A/Plan.md");
        assert_eq!(rewrite(&r, "[[Notes]] [[Plan]]").unwrap(), "[[Plan]] [[B/Plan]]");
    }

    #[test]
    fn code_is_left_alone() {
        let r = renamed(&["bin.md"], "bin.md", "tools.md");
        let code = "```toml\n[[bin]]\n```\n> ~~~\n> [[bin]]\n> ~~~\nuse `[[bin]]` or ``a ` [[bin]]``\n";
        assert_eq!(rewrite(&r, code), None);
        assert_eq!(rewrite(&r, &format!("{code}[[bin]] ` [[bin]]")).unwrap(), format!("{code}[[tools]] ` [[tools]]"));
    }

    #[test]
    fn frontmatter_stays_valid() {
        let text = "---\nsource: \"[[Lamp]]\"\n---\n[[Lamp]]\n";
        let r = renamed(&["Lamp.md"], "Lamp.md", "Desk.md");
        assert_eq!(rewrite(&r, text).unwrap(), "---\nsource: \"[[Desk]]\"\n---\n[[Desk]]\n");
        let r = renamed(&["Lamp.md"], "Lamp.md", "Max's.md");
        assert_eq!(rewrite(&r, text).unwrap(), "---\nsource: \"[[Lamp]]\"\n---\n[[Max's]]\n");
    }

    #[test]
    fn a_name_that_cannot_be_linked_is_left() {
        let r = renamed(&["Lamp.md"], "Lamp.md", "C# lamp.md");
        let mut broken = false;
        assert_eq!(r.rewrite_markdown("[[Lamp]]", &mut broken), None);
        assert!(broken);
        let mut broken = false;
        r.rewrite_markdown("[[Gone]] `[[Lamp]]`", &mut broken);
        assert!(!broken, "only links that worked before can break");
    }

    #[test]
    fn database_cells() {
        let r = renamed(&["L/Lamp.md"], "L/Lamp.md", "L/Desk.md");
        assert_eq!(r.rewrite_cell("L/Lamp.md", &mut false).unwrap(), "L/Desk.md");
        assert_eq!(r.rewrite_cell("L/Lamp", &mut false).unwrap(), "L/Desk");
        assert_eq!(r.rewrite_cell("[[Lamp]]", &mut false).unwrap(), "[[Desk]]");
        assert_eq!(r.rewrite_cell("L/Other.md", &mut false), None);
        assert_eq!(r.rewrite_cell("Lamp", &mut false), None);
    }

    #[test]
    fn finds_links_to_a_file() {
        let t = tree(&["A/Lamp.md", "B/Lamp.md"]);
        let text = "`[[Lamp]]`\n- [ ] ask about [[lamp|the lamp]] and [[Other]]\n";
        assert_eq!(t.mention(text, "A/Lamp.md").unwrap(), "ask about the lamp and Other");
        assert_eq!(t.mention(text, "B/Lamp.md"), None, "[[Lamp]] opens the first one");
        assert_eq!(t.mention("see ![[B/Lamp#Plan]]", "B/Lamp.md").unwrap(), "see !B/Lamp#Plan");
        assert!(t.cell_links_to("B/Lamp.md", "B/Lamp.md"));
        assert!(t.cell_links_to("[[Lamp]]", "A/Lamp.md"));
        assert!(!t.cell_links_to("Lamp", "A/Lamp.md"));
    }

    #[test]
    fn query_blocks_follow_moves() {
        let files = ["Shop/Lamp/Notes.md", "Shop/Lamp/Parts.hnotesdb", "Shop/Lamp/Parts.md", "Shopping/x.md"];
        let r = renamed(&files, "Shop/Lamp", "Archive/Desk lamp");
        let text = "```query\nfrom: notes\nfolder: Shop/Lamp/\nwhere: folder != Shop/Lamp\nwhere: path = Shop/Lamp/Notes.md\nwhere: status = Shop/Lamp\nsql: SELECT 'Shop/Lamp', path FROM notes WHERE folder = 'Shop/Lamp' \n```\n";
        assert_eq!(
            rewrite(&r, text).unwrap(),
            "```query\nfrom: notes\nfolder: Archive/Desk lamp/\nwhere: folder != Archive/Desk lamp\nwhere: path = Archive/Desk lamp/Notes.md\nwhere: status = Shop/Lamp\nsql: SELECT 'Shop/Lamp', path FROM notes WHERE folder = 'Archive/Desk lamp' \n```\n"
        );
        // A database, with or without its extension; its own `folder` column
        // holds anything. The block may be quoted, or run to the end.
        let text = "> ```query\r\n> from: Shop/Lamp/Parts\r\n> where: folder = Shop/Lamp\r\n> ```\r\n```query\nfrom: Shop/Lamp/Parts.hnotesdb";
        assert_eq!(
            rewrite(&r, text).unwrap(),
            "> ```query\r\n> from: Archive/Desk lamp/Parts\r\n> where: folder = Shop/Lamp\r\n> ```\r\n```query\nfrom: Archive/Desk lamp/Parts.hnotesdb"
        );
        assert_eq!(rewrite(&r, "```query\nfrom: notes\nfolder: Shop\n```\n```yaml\nfolder: Shop/Lamp\n```\nfolder: Shop/Lamp"), None);
        let r = renamed(&["jobs.hnotesdb"], "jobs.hnotesdb", "notes.hnotesdb");
        assert_eq!(rewrite(&r, "```query\nfrom: jobs\n```").unwrap(), "```query\nfrom: notes.hnotesdb\n```");
    }

    #[test]
    fn sql_paths_follow_moves() {
        let files = ["Shop/Lamp/Notes.md", "Shop/Lamp/b.md", "Shop/Desk/x.md", "Shop/Desk 2/x.md"];
        let r = renamed(&files, "Shop/Lamp", "Archive/Max's lamp");
        let sql = |r: &Rewriter, s: &str| r.new_sql(s);
        for (old, new) in [
            ("folder = 'Shop/Lamp'", "folder = 'Archive/Max''s lamp'"),
            ("'Shop/Lamp'<>n.Folder", "'Archive/Max''s lamp'<>n.Folder"),
            ("[path]  ==  'Shop/Lamp/b.md'", "[path]  ==  'Archive/Max''s lamp/b.md'"),
            ("folder IS NOT 'Shop/Lamp'", "folder IS NOT 'Archive/Max''s lamp'"),
            ("folder NOT IN ('é', 'Shop/Lamp','Shop')", "folder NOT IN ('é', 'Archive/Max''s lamp','Shop')"),
            ("path like 'Shop/Lamp/%.md'", "path like 'Archive/Max''s lamp/%.md'"),
            ("folder NOT LIKE 'Shop/Lamp%'", "folder NOT LIKE 'Archive/Max''s lamp%'"),
            ("path GLOB 'Shop/Lamp/*'", "path GLOB 'Archive/Max''s lamp/*'"),
        ] {
            let whole = |w: &str| format!("SELECT name FROM notes n WHERE tags != 'é' AND ({w}) -- 'Shop/Lamp'");
            assert_eq!(sql(&r, &whole(old)), Some(whole(new)));
        }
        for same in [
            "name = 'Shop/Lamp'",
            "json_extract(fm, '$.folder') = 'Shop/Lamp'",
            "folder = 'Shop/Lamp' || name",
            "name || folder = 'Shop/Lamp'",
            "folder LIKE '%/Lamp'",
            "folder LIKE 'Shop/%'",
            "folder LIKE 'Shop/Lamp/%' ESCAPE '/'",
            "folder = 'shop/lamp'",
            "folder = 'Shop/Lamp",
            "folder =",
            "path IN (",
        ] {
            assert_eq!(sql(&r, same), None, "{same}");
        }
        // `Desk%` finds `Desk 2` too, so it can't follow `Desk` alone.
        let r = renamed(&files, "Shop/Desk", "Table");
        assert_eq!(sql(&r, "folder LIKE 'Shop/Desk%'"), None);
        assert_eq!(sql(&r, "folder LIKE 'Shop/Desk/%'").unwrap(), "folder LIKE 'Table/%'");
        // A wildcard in the new name would match other folders.
        let r = renamed(&files, "Shop/Desk", "100%");
        assert_eq!(sql(&r, "folder LIKE 'Shop/Desk/%'"), None);
        assert_eq!(sql(&r, "folder = 'Shop/Desk'").unwrap(), "folder = '100%'");
        // SQL runs on to the next setting; blank lines and comments are skipped.
        let r = renamed(&files, "Shop/Lamp", "Lights");
        let text = |folder: &str| format!("> ```query\r\n> from: notes\r\n> sql:\r\n>   SELECT 'é',\r\n>\r\n> # it's\r\n>   path FROM notes WHERE folder =\r\n>     '{folder}' OR\r\n>   path LIKE '{folder}/%'\r\n> view: list\r\n> ```\r\n");
        assert_eq!(rewrite(&r, &text("Shop/Lamp")), Some(text("Lights")));
        let text = |folder: &str| format!("```query\nsql: SELECT 1\n  FROM notes WHERE folder = '{folder}'\nfolder: {folder}\nfrom: notes\n```");
        assert_eq!(rewrite(&r, &text("Shop/Lamp")), Some(text("Lights")));
        // A database's own `folder` column holds anything; the task list's doesn't.
        let r = renamed(&files, "Shop", "Store");
        assert_eq!(rewrite(&r, "```query\nfrom: jobs\nsql: SELECT * FROM data WHERE folder = 'Shop'\n```"), None);
        assert_eq!(
            rewrite(&r, "```query\nfrom: $tasks\nsql: SELECT text FROM tasks WHERE path LIKE 'Shop/Lamp/%'\n```").unwrap(),
            "```query\nfrom: $tasks\nsql: SELECT text FROM tasks WHERE path LIKE 'Store/Lamp/%'\n```"
        );
    }
}
