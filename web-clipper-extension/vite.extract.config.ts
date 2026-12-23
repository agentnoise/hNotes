import { defineConfig } from "vite";
import { resolve } from "node:path";

/** Builds `extract.js`, the script put into pages: one file, no imports.
 *  Runs after the main build and adds to its `dist/`. */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(__dirname, "dist"),
    emptyOutDir: false,
    sourcemap: true,
    lib: {
      entry: resolve(__dirname, "src/extract.ts"),
      formats: ["iife"],
      name: "hnotesClipperExtract",
      fileName: () => "extract.js",
    },
  },
});
