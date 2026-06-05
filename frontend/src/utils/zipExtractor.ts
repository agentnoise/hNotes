/**
 * ZIP extractor — extracts files from ZIP archives for import.
 *
 * Uses fflate (lightweight, ~8KB gzipped) to decompress ZIP files
 * entirely client-side. No backend ZIP dependency needed.
 *
 * Main entry points:
 * - `extractMarkdownFiles(zipBuffer)` — returns File[] of .md files with paths preserved
 * - `extractAllFiles(zipBuffer)` — returns all files in the ZIP as File[]
 * - `listZipEntries(zipBuffer)` — returns entry names without extracting
 */

import { unzipSync } from 'fflate';
import { guessMimeType } from './mimeTypes';

/** Extract all markdown files from a ZIP buffer, preserving directory structure.
 *  Skips dot-prefixed files and directories (e.g., .obsidian/, .siyuan/).
 *  Each returned File has `file.name` set to the full relative path from the
 *  ZIP (e.g., `notes/hello.md`). The import system uses `file.name` as the
 *  FormData filename to preserve directory structure.
 *  Returns an empty array if the ZIP contains no .md files. */
export function extractMarkdownFiles(zipBuffer: ArrayBuffer): File[] {
  const allFiles = extractAllFilesInternal(zipBuffer);
  return allFiles.filter((f) => {
    const name = f.name.toLowerCase();
    return name.endsWith('.md') || name.endsWith('.markdown');
  });
}

/** Extract all non-dot-prefixed files from a ZIP buffer.
 *  Skips entries whose path starts with `.` (e.g., .obsidian/, .git/).
 *  Preserves directory structure in file paths. */
export function extractAllFiles(zipBuffer: ArrayBuffer): File[] {
  return extractAllFilesInternal(zipBuffer);
}

/** List non-hidden entry names in a ZIP without extracting content.
 *  Filters out directory entries (paths ending with `/`), dot-prefixed
 *  paths (e.g., `.obsidian/`, `.git/`), and unsafe paths
 *  (absolute, drive-letter, parent-dir, backslash, null byte).
 *  Useful for previewing ZIP contents before import — only shows files
 *  that would actually be extracted. */
export function listZipEntries(zipBuffer: ArrayBuffer): string[] {
  const result = unzipSync(new Uint8Array(zipBuffer));
  return Object.keys(result).filter(
    (k) => !k.endsWith('/') && !isDotPath(k) && !isUnsafeImportPath(k),
  );
}

// --- Internal ---

function extractAllFilesInternal(zipBuffer: ArrayBuffer): File[] {
  const uint8 = new Uint8Array(zipBuffer);
  let result: { [key: string]: Uint8Array };
  try {
    result = unzipSync(uint8);
  } catch (err) {
    throw new Error(`Failed to extract ZIP: ${err instanceof Error ? err.message : String(err)}`);
  }

  const files: File[] = [];

  for (const [path, data] of Object.entries(result)) {
    // Skip directory entries (paths ending with /)
    if (path.endsWith('/')) continue;

    // Skip dot-prefixed files and directories (e.g., .obsidian/, .git/)
    if (isDotPath(path)) continue;

    // Skip entries whose paths would be rejected by the backend importer
    // (absolute, drive-letter, parent-dir, backslash, null byte). The
    // server is the security boundary; this is defense in depth and a
    // better UX (the user never sees a backend reject for these).
    if (isUnsafeImportPath(path)) continue;

    // Detect MIME type from extension
    const mimeType = guessMimeType(path);

    // Create a File with the path preserved as the filename.
    // FormData.append(name, file, filename) uses the third arg as the
    // upload filename, so the backend gets the full relative path.
    // fflate returns Uint8Array backed by its internal buffer; slice() creates
    // an independent copy whose type satisfies TypeScript's BlobPart constraint.
    const fileData = data.slice();
    const file = new File([fileData], path, { type: mimeType });
    files.push(file);
  }

  return files;
}

/** Check if any path segment starts with a dot (hidden files/dirs). */
function isDotPath(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.'));
}

/** Reject ZIP entry paths that could escape the import target on the server:
 *  absolute paths, drive-letter prefixes, parent-dir segments, backslashes,
 *  and null bytes. Mirrors the backend `validate_user_path` rules — the
 *  client-side filter is defense in depth and a better UX (the user sees
 *  "skipped" instead of a backend-side "failed import" error). */
export function isUnsafeImportPath(path: string): boolean {
  if (path.length === 0) return true;
  if (path.includes('\0')) return true;
  if (path.includes('\\')) return true;
  if (path.startsWith('/')) return true;
  // Windows drive-letter prefix: `C:`, `c:foo`, `D:/Windows`, etc.
  if (
    path.length >= 2 &&
    /^[A-Za-z]/.test(path[0]) &&
    path[1] === ':'
  ) {
    return true;
  }
  // Parent-dir segment anywhere in the forward-slash path.
  if (path.split('/').some((seg) => seg === '..')) return true;
  return false;
}

