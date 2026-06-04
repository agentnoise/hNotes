/**
 * URL safety predicates used across editor surfaces.
 *
 * Different call sites have different threat models — the link-dialog
 * in the note editor accepts relative paths and bare hostnames (a user
 * typing `notes/foo` should work), while the database URL cell renders
 * the value directly as an `<a href>` and needs a strict allowlist.
 * Both live here so the rules are easy to compare side-by-side.
 */

/**
 * Reject the three blanket-banned URI schemes (javascript:, data:,
 * vbscript:). Everything else — http(s), mailto, ftp, relative paths,
 * bare hostnames — is allowed. Use this for the editor link dialog
 * where the user types the URL and we never want the result to
 * execute script if pasted.
 */
export function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('vbscript:')
  ) {
    return false;
  }
  return true;
}

/** Schemes safe to drop into an `<a href>` attribute. */
const SAFE_HREF_SCHEMES = new Set([
  'http:',
  'https:',
  'mailto:',
  'tel:',
  'ftp:',
]);

/**
 * Strict scheme-allowlist for URLs that render directly as an `<a href>`
 * — e.g. database URL cells. `new URL()` alone accepts `javascript:` so
 * we must check the parsed protocol explicitly. Empty / unparseable
 * input returns false.
 */
export function isSafeHrefUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return SAFE_HREF_SCHEMES.has(parsed.protocol);
  } catch {
    return false;
  }
}
