import { defineConfig } from "vite";
import { resolve } from "node:path";

/**
 * Vite config for the hnotes Web Clipper browser extension.
 *
 * Multi-entry build — outputs to `dist/`:
 *   - popup.html (action popup)
 *   - options.html (settings page)
 *   - background.js (MV3 service worker — global script)
 *   - extract.js (put into pages; added by vite.extract.config.ts)
 *   - assets/* (shared chunks: types, api, modulepreload polyfill)
 *   - manifest.json (copied from public/)
 *   - icons/* (copied from public/icons/)
 *
 * `dist/` is what users load as an unpacked extension (Chrome
 * developer mode) or install as a temporary add-on (Firefox
 * about:debugging).
 *
 * Distribution model: sideloaded, no CRX packaging. CRX is Phase 3.
 *
 * The build uses `root: 'src'` so HTML entries land at `dist/popup.html`
 * (not `dist/src/popup.html`), matching the manifest's relative paths.
 * `base: './'` rewrites asset URLs to be relative rather than absolute,
 * which is required because chrome extensions load resources via
 * `chrome.runtime.getURL()` which doesn't tolerate absolute paths.
 */
export default defineConfig({
  root: resolve(__dirname, "src"),
  publicDir: resolve(__dirname, "public"),
  base: "./",
  build: {
    outDir: resolve(__dirname, "dist"),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, "src/popup.html"),
        options: resolve(__dirname, "src/options.html"),
        background: resolve(__dirname, "src/background.ts"),
      },
      output: {
        // `background.ts` is the MV3 service worker — emit as a plain
        // global script (no ESM). Other entries are ESM (HTML pages).
        entryFileNames: (chunk) =>
          chunk.name === "background"
            ? "background.js"
            : "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
