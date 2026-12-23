/** The extension API: `browser` in Firefox, `chrome` in Chrome. */
const g = globalThis as unknown as { browser?: typeof browser; chrome?: unknown };
export const ext = (g.browser ?? g.chrome) as typeof browser;
