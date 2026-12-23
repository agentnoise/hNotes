//! Keep `[[links]]` pointing at the same file when files are renamed or moved.
//!
//! [`LinkIndex`] resolves a link target the way the app does (a port of
//! `resolveTargetPath` in `frontend/src/utils/wikilinkResolver.ts`: keep the
//! two in step). [`Rewriter`] holds the index from before and after a move: a
//! link that no longer reaches the file it reached before gets a new target,
//! in its own style where that still works (by name), else the full path.

use std::collections::HashMap;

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
    /// Notes and databases to look for links in (folder pages included).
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
                if node.path.ends_with(".md") || node.is_database {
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

    /// Notes and databases that may hold links, at their new paths.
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

    /// A new target for a link that would no longer reach its file.
    fn new_target(&self, target: &str, place: Place) -> Option<String> {
        let goal = self.moved(self.before.resolve(target)?);
        if self.after.resolve(target) == Some(goal.as_str()) {
            return None;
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
    }

    /// The text between `[[` and `]]`, with a new target if it needs one.
    fn new_inner(&self, inner: &str, place: Place) -> Option<String> {
        let mut split = inner.find(['|', '#']).unwrap_or(inner.len());
        // In a table the alias is written `[[note\|alias]]`.
        if inner[split..].starts_with('|') && inner[..split].ends_with('\\') {
            split -= 1;
        }
        let (target, tail) = inner.split_at(split);
        Some(self.new_target(target, place)? + tail)
    }

    /// `markdown` with its links brought up to date; `None` when none changed.
    /// Links in code are left alone: the app doesn't treat them as links.
    pub fn rewrite_markdown(&self, markdown: &str) -> Option<String> {
        if !markdown.contains("[[") {
            return None;
        }
        let mut out = String::with_capacity(markdown.len());
        let mut changed = false;
        let mut in_yaml = false;
        let mut fence: Option<(char, usize)> = None;
        let has_yaml = {
            let mut lines = markdown.lines().map(str::trim_end);
            lines.next() == Some("---") && lines.any(|l| l == "---")
        };
        for (i, line) in markdown.split_inclusive('\n').enumerate() {
            if has_yaml && (i == 0 || in_yaml) {
                in_yaml = i == 0 || line.trim_end() != "---";
                changed |= self.rewrite_line(line, true, &mut out);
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
                    }
                    out.push_str(line);
                }
                None if is_fence && !(mark == '`' && text[run..].contains('`')) => {
                    fence = Some((mark, run));
                    out.push_str(line);
                }
                None => changed |= self.rewrite_line(line, false, &mut out),
            }
        }
        changed.then_some(out)
    }

    fn rewrite_line(&self, line: &str, yaml: bool, out: &mut String) -> bool {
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
            let new = self.new_inner(inner, place);
            changed |= new.is_some();
            out.push_str("[[");
            out.push_str(new.as_deref().unwrap_or(inner));
            out.push_str("]]");
            at += end + 4;
        }
        out.push_str(&line[at..]);
        changed
    }

    /// A database's note-link cell: `[[a link]]`, or a plain path.
    pub fn rewrite_cell(&self, cell: &str) -> Option<String> {
        let value = cell.trim();
        if let Some(inner) = value.strip_prefix("[[").and_then(|v| v.strip_suffix("]]")) {
            return Some(format!("[[{}]]", self.new_inner(inner, Place::Text)?));
        }
        let old = self.before.by_path.get(value).map(|&i| self.before.files[i].as_str())?;
        let new = self.moved(old);
        let new = if old == value { new } else { strip_ext(&new).to_string() };
        (new != value).then_some(new)
    }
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
        let new = r
            .rewrite_markdown("[[Lamp]] [[lamp|it]] [[P/Lamp#Plan]] [[P/Lamp.md]] ![[Lamp]] [[Other]] [[Gone]]\r\n| [[Lamp\\|x]] |")
            .unwrap();
        assert_eq!(
            new,
            "[[Desk lamp]] [[Desk lamp|it]] [[P/Desk lamp#Plan]] [[P/Desk lamp.md]] ![[Desk lamp]] [[Other]] [[Gone]]\r\n| [[Desk lamp\\|x]] |"
        );
        assert_eq!(r.rewrite_markdown("[[Other]] and [[a.pdf#page=2]]"), None);
        let pdf = renamed(&["a.pdf"], "a.pdf", "Docs/b.pdf");
        assert_eq!(pdf.rewrite_markdown("[[a.pdf#page=2]]").unwrap(), "[[b.pdf#page=2]]");
    }

    #[test]
    fn a_move_only_touches_links_by_path() {
        let r = renamed(&["P/Lamp/Notes.md", "P/Lamp/Parts.hnotesdb"], "P/Lamp", "Archive/Lamp");
        assert_eq!(
            r.rewrite_markdown("[[Notes]] [[P/Lamp/Notes]] [[P/Lamp/Parts]] [[Lamp/Notes]]").unwrap(),
            "[[Notes]] [[Archive/Lamp/Notes]] [[Archive/Lamp/Parts]] [[Lamp/Notes]]"
        );
    }

    #[test]
    fn shared_names_keep_pointing_at_the_same_note() {
        // [[Notes]] means A/Notes, the first in the tree. Renamed, the other
        // one must not take its links over.
        let r = renamed(&["A/Notes.md", "B/Notes.md"], "A/Notes.md", "A/Plan.md");
        assert_eq!(r.rewrite_markdown("[[Notes]] [[B/Notes]]").unwrap(), "[[Plan]] [[B/Notes]]");
        // The new name is taken by a note earlier in the tree: use the path.
        let r = renamed(&["A/Plan.md", "B/Notes.md"], "B/Notes.md", "B/Plan.md");
        assert_eq!(r.rewrite_markdown("[[Notes]] [[Plan]]").unwrap(), "[[B/Plan]] [[Plan]]");
        // The renamed note would take over [[Plan]]: pin the old meaning.
        let r = renamed(&["A/Notes.md", "B/Plan.md"], "A/Notes.md", "A/Plan.md");
        assert_eq!(r.rewrite_markdown("[[Notes]] [[Plan]]").unwrap(), "[[Plan]] [[B/Plan]]");
    }

    #[test]
    fn code_is_left_alone() {
        let r = renamed(&["bin.md"], "bin.md", "tools.md");
        let code = "```toml\n[[bin]]\n```\n> ~~~\n> [[bin]]\n> ~~~\nuse `[[bin]]` or ``a ` [[bin]]``\n";
        assert_eq!(r.rewrite_markdown(code), None);
        assert_eq!(r.rewrite_markdown(&format!("{code}[[bin]] ` [[bin]]")).unwrap(), format!("{code}[[tools]] ` [[tools]]"));
    }

    #[test]
    fn frontmatter_stays_valid() {
        let text = "---\nsource: \"[[Lamp]]\"\n---\n[[Lamp]]\n";
        let r = renamed(&["Lamp.md"], "Lamp.md", "Desk.md");
        assert_eq!(r.rewrite_markdown(text).unwrap(), "---\nsource: \"[[Desk]]\"\n---\n[[Desk]]\n");
        let r = renamed(&["Lamp.md"], "Lamp.md", "Max's.md");
        assert_eq!(r.rewrite_markdown(text).unwrap(), "---\nsource: \"[[Lamp]]\"\n---\n[[Max's]]\n");
    }

    #[test]
    fn a_name_that_cannot_be_linked_is_left() {
        let r = renamed(&["Lamp.md"], "Lamp.md", "C# lamp.md");
        assert_eq!(r.rewrite_markdown("[[Lamp]]"), None);
    }

    #[test]
    fn database_cells() {
        let r = renamed(&["L/Lamp.md"], "L/Lamp.md", "L/Desk.md");
        assert_eq!(r.rewrite_cell("L/Lamp.md").unwrap(), "L/Desk.md");
        assert_eq!(r.rewrite_cell("L/Lamp").unwrap(), "L/Desk");
        assert_eq!(r.rewrite_cell("[[Lamp]]").unwrap(), "[[Desk]]");
        assert_eq!(r.rewrite_cell("L/Other.md"), None);
        assert_eq!(r.rewrite_cell("Lamp"), None);
    }
}
