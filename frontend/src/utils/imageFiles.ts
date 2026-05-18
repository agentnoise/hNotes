/**
 * Pure helpers for extracting supported image files from a clipboard or
 * drag DataTransfer. No Svelte/editor deps.
 *
 * Supported types match the backend `IMAGE_TYPES` and the picker accept
 * list: JPEG, PNG, GIF, WebP, SVG.
 */

export const SUPPORTED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/svg+xml',
]);

function isSupportedImage(file: File): boolean {
  return SUPPORTED_IMAGE_MIME.has(file.type);
}

/**
 * Collect supported image files from a DataTransfer (clipboard paste or
 * drop). Reads `.files` first, falling back to `.items` for clipboard
 * paste of screenshot data. Returns [] for null input or no image files
 * (so callers can cheaply decide not to intercept the event).
 */
export function extractImageFiles(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];

  if (dt.files && dt.files.length > 0) {
    for (const file of Array.from(dt.files)) {
      if (isSupportedImage(file)) out.push(file);
    }
  }

  // Clipboard screenshots often arrive via items rather than files.
  if (out.length === 0 && dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && SUPPORTED_IMAGE_MIME.has(item.type)) {
        const file = item.getAsFile();
        if (file && isSupportedImage(file)) out.push(file);
      }
    }
  }

  return out;
}
