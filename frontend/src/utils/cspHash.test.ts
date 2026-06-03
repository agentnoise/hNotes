import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

/**
 * Drift guard for the inline FOUC theme-init script in index.html.
 *
 * The script's body is allowlisted in the production Content-Security-Policy
 * (frontend/nginx.conf) via a SHA-256 hash. If the script changes — even
 * one byte of whitespace — the browser will refuse to execute it under CSP
 * and the user sees a flash of unstyled content (or worse, no app load).
 *
 * This test catches that drift in CI before it reaches production. If it
 * fails, the test prints the new hash; copy it into nginx.conf's
 * Content-Security-Policy directive (BOTH the top-level header and the
 * /healthz location-block re-emit) and re-run.
 */
describe('CSP inline-script hash', () => {
  it('matches the sha256 pinned in nginx.conf', () => {
    const root = resolve(__dirname, '../../..');
    const html = readFileSync(resolve(root, 'frontend/index.html'), 'utf8');
    const nginxConf = readFileSync(resolve(root, 'frontend/nginx.conf'), 'utf8');

    // Find the real <script> tag — skip the HTML comment that mentions
    // "the inline script below". The comment opens with "<!--" and ends
    // with "-->"; the script tag is `<script>...` followed by `</script>`
    // on its own indented line. Easiest robust approach: strip HTML
    // comments first, then match the first script element.
    const stripped = html.replace(/<!--[\s\S]*?-->/g, '');
    const scriptMatch = stripped.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch, 'index.html should contain an inline <script>').not.toBeNull();
    const body = scriptMatch![1];

    const computed =
      'sha256-' + createHash('sha256').update(body).digest('base64');

    // Pull every sha256-* token out of nginx.conf and require ours is
    // present. (The hash appears twice — top-level + /healthz block —
    // both should match.)
    const pinnedHashes = Array.from(
      nginxConf.matchAll(/'(sha256-[A-Za-z0-9+/=]+)'/g),
      (m) => m[1],
    );

    if (!pinnedHashes.includes(computed)) {
      throw new Error(
        [
          'The inline <script> in index.html does not match the pinned CSP hash.',
          `Computed: ${computed}`,
          `Pinned in nginx.conf: ${pinnedHashes.join(', ') || '(none found)'}`,
          '',
          'If the script change was intentional, replace ALL sha256-* tokens',
          "in frontend/nginx.conf's Content-Security-Policy directive with the",
          'computed hash above (currently appears in both the top-level header',
          'and the /healthz location-block re-emit).',
        ].join('\n'),
      );
    }
  });
});
