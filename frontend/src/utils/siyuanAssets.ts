/**
 * siyuanAssets.ts — Asset path rewriting for SiYuan imports.
 *
 * Handles three concerns:
 * 1. Rewriting SiYuan `assets/` paths to hnotes `.assets/images/` paths
 * 2. Parsing `title-img` CSS property to extract the image filename
 * 3. Filtering asset files from the ZIP (images only, no .excalidraw)
 */

const IMAGE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.ico',
]);

const SKIP_DIRECTORIES = new Set([
  'ExcalidrawFiles',
]);

/**
 * Rewrite a SiYuan asset path to an hnotes image path.
 *
 * SiYuan paths: `assets/photo.jpg` or `assets/ExcalidrawFiles/board.excalidraw`
 * hnotes paths: `.assets/images/photo.jpg`
 *
 * Strips hash suffixes from filenames (e.g., `photo-abc123.jpg` → `photo.jpg`)
 * only when the hash segment looks like a SiYuan-style content hash
 * (8+ hex characters preceded by a hyphen).
 */
export function rewriteAssetPath(path: string): string {
  let filename = path.replace(/^assets\//, '');

  if (filename.startsWith('ExcalidrawFiles/')) {
    return `.assets/images/${filename.replace('ExcalidrawFiles/', '')}`;
  }

  filename = stripHashSuffix(filename);
  return `.assets/images/${filename}`;
}

/**
 * Check if a ZIP entry path represents an image asset that should be imported.
 *
 * Returns true for files under `assets/` that have an image extension.
 * Excludes `.excalidraw` files and the `ExcalidrawFiles/` subdirectory.
 */
export function isImageAsset(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');

  if (!normalized.startsWith('assets/')) return false;

  const segments = normalized.split('/');
  if (segments.length < 2) return false;

  const subDir = segments[1];
  if (SKIP_DIRECTORIES.has(subDir)) return false;

  const ext = getExtension(normalized).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

/**
 * Get the hnotes target path for an asset file from the ZIP.
 *
 * Input: `assets/photo-abc123.jpg`
 * Output: `.assets/images/photo.jpg`
 */
export function getAssetTargetPath(zipPath: string): string {
  const filename = zipPath.replace(/^assets\//, '');
  const cleanName = stripHashSuffix(filename);
  return `.assets/images/${cleanName}`;
}

/**
 * Parse a SiYuan `title-img` CSS property value to extract the image filename.
 *
 * Input:  `background-image:url("assets/photo-abc123.jpg")`
 * Input:  `background-image:url('assets/photo.jpg')`
 * Input:  `background-image:url(assets/photo.jpg)`
 * Returns: `assets/photo-abc123.jpg` (the raw path, before rewriting)
 * Returns: null if the property cannot be parsed.
 */
export function extractTitleImagePath(titleImg: string): string | null {
  const match = titleImg.match(/url\(\s*["']?(.*?)["']?\s*\)/);
  return match ? match[1] : null;
}

/**
 * Sanitize a string for use as a filename or database name.
 * Replaces filesystem-unsafe characters with hyphens and collapses whitespace.
 */
export function sanitizeForFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @deprecated Use sanitizeForFilename instead */
export const sanitizeTitleForFilename = sanitizeForFilename;

/**
 * Strip a SiYuan-style content hash suffix from a filename.
 *
 * SiYuan appends content hashes to filenames like `photo-abc123.jpg`.
 * We detect these by looking for a hyphen followed by 6+ hex characters
 * immediately before the file extension.
 *
 * Examples:
 *   `photo-abc123.jpg` → `photo.jpg`  (if "abc123" is ≥6 hex chars)
 *   `my-file-d4e5f6a7.png` → `my-file.png`
 *   `regular-name.jpg` → `regular-name.jpg` (no hash)
 *   `photo-123.jpg` → `photo-123.jpg` (too short, probably intentional)
 */
function stripHashSuffix(filename: string): string {
  const ext = getExtension(filename);
  if (!ext) {
    const hashMatch = filename.match(/^(.+)-([a-f0-9]{6,})$/i);
    if (hashMatch) return hashMatch[1];
    return filename;
  }

  const base = filename.slice(0, filename.length - ext.length);
  const hashMatch = base.match(/^(.+)-([a-f0-9]{6,})$/i);
  if (hashMatch) {
    return `${hashMatch[1]}${ext}`;
  }
  return filename;
}

function getExtension(filename: string): string {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot === -1) return '';
  return filename.slice(lastDot);
}