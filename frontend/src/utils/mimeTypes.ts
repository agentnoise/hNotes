/**
 * MIME type guessing utility — determines content type from file extension.
 *
 * Handles common text formats (markdown, plain text, JSON, YAML)
 * and image formats (PNG, JPEG, GIF, SVG, WebP).
 * Returns application/octet-stream for unknown extensions.
 */

export function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'text/yaml';
  return 'application/octet-stream';
}