/**
 * Directory tree builder for the `/Directory` slash command.
 * Pure TypeScript — no Svelte/editor instance dependencies.
 *
 * Given the note you're editing and the file tree, produces a nested bullet
 * list (as TipTap/ProseMirror JSON) of the containing folder's contents:
 *   - notes / databases / whiteboards / diagrams become `[[wikilinks]]`
 *   - sub-folders become bold labels with their own nested list beneath them
 *
 * A folder overview note (`folder/.folder.md`) and any note inside `folder`
 * both resolve to that folder's contents — we key off the containing directory.
 */

import type { JSONContent } from '@tiptap/core';
import type { FileNode } from '@app-types/index';
import { noteNameFromPath } from './wikilinkResolver';

/** The folder a `/Directory` command should list, plus its children. */
export interface DirectoryContext {
  /** Folder name ('' for the workspace root). */
  folderName: string;
  /** Immediate children of that folder. */
  children: FileNode[];
}

/** Result of building the directory content. */
export interface DirectoryBuild {
  /** A `bulletList` JSON node, or null when the folder has no children. */
  content: JSONContent | null;
  /** Number of linkable items (notes/dbs/whiteboards/diagrams) in the tree. */
  count: number;
}

/** Recursively find a directory node by its full path. */
function findDirNode(path: string, nodes: FileNode[]): FileNode | null {
  for (const node of nodes) {
    if (node.is_dir && node.path === path) return node;
    if (node.is_dir && node.children) {
      const found = findDirNode(path, node.children);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Resolve which folder's children a `/Directory` run should list.
 *
 * Uses the directory that contains `selectedPath`. For a folder overview note
 * (`folder/.folder.md`) that is the folder itself; for a regular note it is the
 * folder the note lives in; for a root-level note (or no selection) it is the
 * workspace root (the top-level tree).
 *
 * Returns null only when `selectedPath` names a folder that isn't in the tree.
 */
export function resolveDirectoryContext(
  selectedPath: string | null,
  tree: FileNode[],
): DirectoryContext | null {
  if (!selectedPath || !selectedPath.includes('/')) {
    return { folderName: '', children: tree };
  }
  const dirPath = selectedPath.substring(0, selectedPath.lastIndexOf('/'));
  const node = findDirNode(dirPath, tree);
  if (!node) return null;
  return { folderName: node.name, children: node.children ?? [] };
}

/** Sort: directories first, then alphabetical (case-insensitive). */
function sortNodes(nodes: FileNode[]): FileNode[] {
  return [...nodes].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

function wikilinkText(name: string): JSONContent {
  // The WikilinkMark serializes by wrapping the text in [[ ]], so the text
  // content must equal the link target for a correct `[[name]]` round-trip.
  return { type: 'text', text: name, marks: [{ type: 'wikilink', attrs: { target: name } }] };
}

function boldText(text: string): JSONContent {
  return { type: 'text', text, marks: [{ type: 'bold' }] };
}

/** Build one `listItem` for a node, recursing into folders. */
function buildListItem(node: FileNode): { item: JSONContent; count: number } {
  if (!node.is_dir) {
    const name = noteNameFromPath(node.path);
    return {
      item: { type: 'listItem', content: [{ type: 'paragraph', content: [wikilinkText(name)] }] },
      count: 1,
    };
  }

  // Folder: a bold label, with a nested list of its children (if any).
  const children = sortNodes(node.children ?? []);
  const childItems: JSONContent[] = [];
  let count = 0;
  for (const child of children) {
    const built = buildListItem(child);
    childItems.push(built.item);
    count += built.count;
  }

  const content: JSONContent[] = [{ type: 'paragraph', content: [boldText(node.name)] }];
  if (childItems.length > 0) {
    content.push({ type: 'bulletList', content: childItems });
  }
  return { item: { type: 'listItem', content }, count };
}

/**
 * Build a nested bullet list (ProseMirror JSON) for a folder's children.
 * Returns `{ content: null, count: 0 }` when there are no children at all.
 */
export function buildDirectoryContent(children: FileNode[]): DirectoryBuild {
  const sorted = sortNodes(children);
  const items: JSONContent[] = [];
  let count = 0;
  for (const child of sorted) {
    const built = buildListItem(child);
    items.push(built.item);
    count += built.count;
  }
  if (items.length === 0) return { content: null, count: 0 };
  return { content: { type: 'bulletList', content: items }, count };
}
