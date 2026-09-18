/**
 * Wikilink resolver — resolves [[wikilink]] target names to file paths.
 * Pure TypeScript — no Svelte dependencies.
 *
 * Resolution strategy:
 * 1. Exact match: If the target matches a file name (without .md) exactly, resolve to that path.
 * 2. Case-insensitive match: If no exact match, try case-insensitive matching.
 * 3. Partial match: If the target contains '/', treat the last segment as the note name
 *    and the rest as a folder path prefix.
 * 4. No match: Return null — caller should offer to create the note.
 */

import type { FileNode } from '@app-types/index';

/** File extensions that are stripped when comparing/deriving wikilink targets. */
const KNOWN_EXT_RE = /\.(md|hnotesdb|whiteboard|wnote)$/i;

/**
 * Strip a known hnotes file extension from a path, preserving any folder
 * prefix. e.g., "folder/note.md" → "folder/note", "MyDB.hnotesdb" → "MyDB".
 * Unlike {@link noteNameFromPath}, this keeps the full path.
 */
export function stripKnownExtension(path: string): string {
  return path.replace(KNOWN_EXT_RE, '');
}

/**
 * Extract the note name (without extension) from a file node path.
 * e.g., "folder/note.md" → "note", "note.md" → "note"
 */
export function noteNameFromPath(path: string): string {
  const withoutExt = stripKnownExtension(path);
  const segments = withoutExt.split('/');
  return segments[segments.length - 1] || '';
}

/**
 * Given a raw wikilink target that may carry an Obsidian-style alias
 * (`path/to/note|Display Text`), return just the resolvable target part
 * (everything before the first `|`). Targets without a pipe are returned
 * unchanged. The display alias is purely cosmetic and never used for
 * resolution.
 */
export function wikilinkTarget(raw: string): string {
  const pipe = raw.indexOf('|');
  return pipe >= 0 ? raw.slice(0, pipe) : raw;
}

/**
 * Result of resolving a wikilink target.
 */
export interface WikilinkResolution {
  /** The resolved full file path (e.g., "folder/note.md") */
  path: string;
  /** Whether the target note exists in the tree */
  exists: boolean;
  /** §55 PDF deep-link fragment parsed from `[[file.pdf#page=5]]` /
   *  `[[file.pdf#anno=abc]]`. Absent for plain links. */
  fragment?: { page?: number; anno?: string };
}

/**
 * Resolve a wikilink target string to a file path in the tree.
 *
 * @param target - The wikilink target (e.g., "My Note", "folder/My Note")
 * @param tree - The file tree nodes to search
 * @returns The resolution result, or null if no match found
 */
export function resolveWikilink(
  rawTarget: string,
  tree: FileNode[],
): WikilinkResolution | null {
  // Drop any `|alias` display suffix, then split off a `#page=N` / `#anno=ID`
  // fragment (§55 PDF deep-links) before resolving the path.
  const aliasStripped = wikilinkTarget(rawTarget);
  const hashIdx = aliasStripped.indexOf('#');
  const fragment =
    hashIdx === -1 ? undefined : parseWikilinkFragment(aliasStripped.slice(hashIdx + 1));
  const pathPart = hashIdx === -1 ? aliasStripped : aliasStripped.slice(0, hashIdx);
  const res = resolveTargetPath(pathPart, tree);
  return res && fragment ? { ...res, fragment } : res;
}

/** Parse a wikilink fragment into a PDF deep-link target. */
function parseWikilinkFragment(frag: string): { page?: number; anno?: string } | undefined {
  const page = /^page=(\d+)$/.exec(frag);
  if (page) return { page: parseInt(page[1], 10) };
  const anno = /^anno=(.+)$/.exec(frag);
  if (anno) return { anno: anno[1] };
  return undefined;
}

/** Resolve an alias- and fragment-stripped target to a node path. */
function resolveTargetPath(
  target: string,
  tree: FileNode[],
): WikilinkResolution | null {
  // Strategy 0: Exact path match. When a link carries a full workspace path
  // (as dropdown-inserted links now do), resolve to that exact node. This is
  // what disambiguates same-named files/databases — a bare-name match would
  // otherwise always pick the first one in the tree.
  const exactPath = findNodeByExactPath(target, tree);
  if (exactPath) {
    return { path: exactPath.path, exists: true };
  }

  // Strategy 1: Exact name match (target matches a note name exactly)
  const exactMatch = findNodeByName(target, tree, false);
  if (exactMatch) {
    return { path: exactMatch.path, exists: true };
  }

  // Strategy 2: Case-insensitive name match
  const ciMatch = findNodeByName(target, tree, true);
  if (ciMatch) {
    return { path: ciMatch.path, exists: true };
  }

  // Strategy 3: Target contains path separators — match folder + name
  if (target.includes('/')) {
    const lastSlash = target.lastIndexOf('/');
    const folderPrefix = target.substring(0, lastSlash);
    const noteName = target.substring(lastSlash + 1);
    const pathMatch = findNodeByFolderPath(folderPrefix, noteName, tree);
    if (pathMatch) {
      return { path: pathMatch.path, exists: true };
    }
  }

  // No match found — return non-existent resolution for creation
  // Use the target as a root-level note path with .md extension
  const suggestedPath = target.endsWith('.md') ? target : `${target}.md`;
  return { path: suggestedPath, exists: false };
}

/**
 * Find a file node whose path matches `target` exactly — either the raw path
 * or the path with its known extension stripped (so both "folder/Task" and
 * "folder/Task.hnotesdb" match the same node). Searches recursively. This is
 * the disambiguating lookup for links that carry a full path.
 */
function findNodeByExactPath(target: string, tree: FileNode[]): FileNode | null {
  const targetStripped = stripKnownExtension(target);
  for (const node of tree) {
    if (!node.is_dir) {
      if (node.path === target || stripKnownExtension(node.path) === targetStripped) {
        return node;
      }
    }
    if (node.is_dir && node.children) {
      const found = findNodeByExactPath(target, node.children);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Find a file node by its note name (without .md extension).
 * Searches the entire tree recursively.
 */
function findNodeByName(
  name: string,
  tree: FileNode[],
  caseInsensitive: boolean,
): FileNode | null {
  for (const node of tree) {
    if (!node.is_dir) {
      const nodeName = noteNameFromPath(node.path);
      if (caseInsensitive) {
        if (nodeName.toLowerCase() === name.toLowerCase()) return node;
      } else {
        if (nodeName === name) return node;
      }
    }
    if (node.is_dir && node.children) {
      const found = findNodeByName(name, node.children, caseInsensitive);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Find a file node by folder path prefix and note name.
 * e.g., folderPrefix="docs", noteName="readme" matches "docs/readme.md"
 */
function findNodeByFolderPath(
  folderPrefix: string,
  noteName: string,
  tree: FileNode[],
): FileNode | null {
  for (const node of tree) {
    if (node.is_dir && node.children) {
      // Check if this folder matches the prefix
      if (node.path === folderPrefix || node.name.toLowerCase() === folderPrefix.toLowerCase()) {
        // Search within this folder for the note name
        const found = findNodeByName(noteName, node.children, false);
        if (found) return found;
        // Try case-insensitive within folder
        const ciFound = findNodeByName(noteName, node.children, true);
        if (ciFound) return ciFound;
      }
      // Recurse into subdirectories
      const found = findNodeByFolderPath(folderPrefix, noteName, node.children);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Determine the kind of a file node for wikilink icon differentiation.
 */
export function fileNodeKind(node: FileNode): 'note' | 'database' | 'whiteboard' {
  if (node.is_database) return 'database';
  if (node.is_whiteboard) return 'whiteboard';
  return 'note';
}

/**
 * Get all note names (without extension) from the file tree.
 * Used for the wikilink autocomplete dropdown.
 * Includes file kind for icon differentiation in the menu.
 */
export function getAllNoteNames(tree: FileNode[]): { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' }[] {
  const results: { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' }[] = [];
  function collect(nodes: FileNode[]): void {
    for (const node of nodes) {
      if (!node.is_dir) {
        results.push({
          name: noteNameFromPath(node.path),
          path: node.path,
          kind: fileNodeKind(node),
        });
      }
      if (node.is_dir && node.children) {
        collect(node.children);
      }
    }
  }
  collect(tree);
  return results;
}

/**
 * Filter note names by a query string for autocomplete.
 * Case-insensitive substring matching.
 */
export function filterNoteNames(
  notes: { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' }[],
  query: string,
): { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' }[] {
  if (!query) return notes;
  const lowerQuery = query.toLowerCase();
  return notes.filter(
    (n) =>
      n.name.toLowerCase().includes(lowerQuery) ||
      n.path.toLowerCase().includes(lowerQuery),
  );
}

/**
 * Extract all wikilink targets from a markdown content string.
 * Returns an array of target strings found in [[target]] syntax. Any
 * `|alias` display suffix is stripped so callers (backlinks, graph) key on
 * the resolvable target, not the cosmetic label.
 */
export function extractWikilinks(content: string): string[] {
  const regex = /\[\[([^\]]+?)\]\]/g;
  const targets: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    targets.push(wikilinkTarget(match[1]));
  }
  return targets;
}

/**
 * Get the note name (without .md extension) from a full file path.
 * Just the last segment minus extension.
 */
export function getNoteNameFromPath(path: string): string {
  return noteNameFromPath(path);
}
