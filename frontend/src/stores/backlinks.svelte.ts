/**
 * Backlinks store — manages backlink scanning and indexing.
 * Uses Svelte 5 runes for shared reactive state.
 *
 * A backlink is a note that contains [[current-note-name]] in its content.
 * This store builds a lightweight backlink index by scanning note content
 * from the file tree data.
 */

import { getTree } from './fileTree.svelte';
import { getNote } from '@api/client';
import { extractWikilinks, noteNameFromPath } from '@utils/wikilinkResolver';
import type { FileNode } from '@app-types/index';

/** A backlink entry — a note that links to the current note */
export interface BacklinkEntry {
  /** Full file path of the linking note */
  path: string;
  /** Note name (without .md extension) */
  name: string;
}

/** Current backlinks for the active note */
let backlinks = $state<BacklinkEntry[]>([]);

/** Whether backlinks are being scanned */
let scanning = $state(false);

/** Error message if scanning failed */
let error = $state<string | null>(null);

/** Note path that was last scanned */
let scannedPath = $state<string | null>(null);

/**
 * Get the current backlinks list.
 */
export function getBacklinks(): BacklinkEntry[] {
  return backlinks;
}

/**
 * Get whether backlinks are being scanned.
 */
export function isScanning(): boolean {
  return scanning;
}

/**
 * Get any scanning error.
 */
export function getError(): string | null {
  return error;
}

/**
 * Get the path that was last scanned.
 */
export function getScannedPath(): string | null {
  return scannedPath;
}

/**
 * Scan for backlinks to a given note path.
 * Loads content from each note in the tree and checks for [[wikilinks]]
 * that reference the target note name.
 *
 * This is a lightweight Phase 1 implementation that scans all notes.
 * Phase 2 will add a dedicated search index for better performance.
 *
 * @param targetPath - The path of the note to find backlinks for
 */
export async function scanBacklinks(targetPath: string): Promise<void> {
  // Avoid duplicate scans
  if (scanning && scannedPath === targetPath) return;

  scannedPath = targetPath;
  scanning = true;
  error = null;
  backlinks = [];

  const targetName = noteNameFromPath(targetPath);
  if (!targetName) {
    scanning = false;
    return;
  }

  const tree = getTree();
  const allNotes = collectNotePaths(tree);

  const foundBacklinks: BacklinkEntry[] = [];

  // Scan each note for wikilinks referencing the target
  // Use Promise.allSettled to handle individual note load failures gracefully
  const results = await Promise.allSettled(
    allNotes
      .filter((path) => path !== targetPath) // Don't scan self
      .map(async (notePath) => {
        try {
          const result = await getNote(notePath);
          const wikilinks = extractWikilinks(result.content);
          // Check if any wikilink references the target note name
          const hasLink = wikilinks.some((wl) => {
            const wlName = noteNameFromPath(wl.endsWith('.md') ? wl : `${wl}.md`);
            return wlName.toLowerCase() === targetName.toLowerCase();
          });
          if (hasLink) {
            return {
              path: notePath,
              name: noteNameFromPath(notePath),
            } as BacklinkEntry;
          }
          return null;
        } catch {
          // Skip notes that fail to load (e.g., permission errors)
          return null;
        }
      }),
  );

  for (const result of results) {
    if (result.status === 'fulfilled' && result.value) {
      foundBacklinks.push(result.value);
    }
  }

  // Only update if still the current scan target
  if (scannedPath === targetPath) {
    backlinks = foundBacklinks;
    scanning = false;
  }
}

/**
 * Clear backlinks (e.g., when no note is selected).
 */
export function clearBacklinks(): void {
  backlinks = [];
  scanning = false;
  error = null;
  scannedPath = null;
}

/**
 * Reset store state (for testing).
 */
export function resetStore(): void {
  backlinks = [];
  scanning = false;
  error = null;
  scannedPath = null;
}

/**
 * Collect all markdown note file paths from the tree recursively.
 * Only scans .md files — databases, whiteboards, and diagrams
 * don't contain wikilink syntax in their content.
 */
function collectNotePaths(nodes: FileNode[]): string[] {
  const paths: string[] = [];
  function collect(nodeList: FileNode[]): void {
    for (const node of nodeList) {
      if (!node.is_dir && node.path.endsWith('.md')) {
        paths.push(node.path);
      }
      if (node.is_dir && node.children) {
        collect(node.children);
      }
    }
  }
  collect(nodes);
  return paths;
}
