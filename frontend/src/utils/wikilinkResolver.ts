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

/**
 * Extract the note name (without .md extension) from a file node path.
 * e.g., "folder/note.md" → "note", "note.md" → "note"
 */
export function noteNameFromPath(path: string): string {
  const withoutExt = path.replace(/\.(md|hnotesdb|whiteboard|diagram)$/i, '');
  const segments = withoutExt.split('/');
  return segments[segments.length - 1] || '';
}

/**
 * Result of resolving a wikilink target.
 */
export interface WikilinkResolution {
  /** The resolved full file path (e.g., "folder/note.md") */
  path: string;
  /** Whether the target note exists in the tree */
  exists: boolean;
}

/**
 * Resolve a wikilink target string to a file path in the tree.
 *
 * @param target - The wikilink target (e.g., "My Note", "folder/My Note")
 * @param tree - The file tree nodes to search
 * @returns The resolution result, or null if no match found
 */
export function resolveWikilink(
  target: string,
  tree: FileNode[],
): WikilinkResolution | null {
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
export function fileNodeKind(node: FileNode): 'note' | 'database' | 'whiteboard' | 'diagram' {
  if (node.is_database) return 'database';
  if (node.is_whiteboard) return 'whiteboard';
  if (node.is_diagram) return 'diagram';
  return 'note';
}

/**
 * Get all note names (without extension) from the file tree.
 * Used for the wikilink autocomplete dropdown.
 * Includes file kind for icon differentiation in the menu.
 */
export function getAllNoteNames(tree: FileNode[]): { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' | 'diagram' }[] {
  const results: { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' | 'diagram' }[] = [];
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
  notes: { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' | 'diagram' }[],
  query: string,
): { name: string; path: string; kind: 'note' | 'database' | 'whiteboard' | 'diagram' }[] {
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
 * Returns an array of target strings found in [[target]] syntax.
 */
export function extractWikilinks(content: string): string[] {
  const regex = /\[\[([^\]]+?)\]\]/g;
  const targets: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    targets.push(match[1]);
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
