/**
 * URL helpers shared across the API client modules.
 *
 * Two patterns appeared 30+ times across `client.ts` and `ai.ts`:
 *   1. building the optional `?root=<encoded>` query suffix used to scope
 *      a request to a non-active workspace
 *   2. percent-encoding each segment of a slash-separated path
 *      (AGENTS.md rule: encode segments individually, preserve `/`)
 */

/** Returns `?root=<encoded>` when a root is provided, or an empty string. */
export function rootQuery(root?: string): string {
  return root ? `?root=${encodeURIComponent(root)}` : '';
}

/** Percent-encode each `/`-delimited segment, preserving the separators. */
export function encodePathSegments(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}
