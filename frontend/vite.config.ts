import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'path';
import { readFileSync } from 'fs';

const pkg = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, './package.json'), 'utf-8'),
) as { version: string };

export default defineConfig({
  plugins: [svelte()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    // §61 — bump the browser baseline so esbuild allows top-level
    // `await` (used by some recent deps). Vite's default baseline
    // (chrome87/edge88/firefox78/safari14/es2020) predates the
    // feature and fails the production build. The app ships through
    // a controlled-browser environment so esnext is safe; if we ever
    // need broader compatibility, narrow to 'es2022' instead.
    target: 'esnext',
  },
  resolve: {
    alias: {
      '@api': path.resolve(import.meta.dirname, './src/api'),
      '@components': path.resolve(import.meta.dirname, './src/components'),
      '@stores': path.resolve(import.meta.dirname, './src/stores'),
      '@app-types': path.resolve(import.meta.dirname, './src/types'),
      '@utils': path.resolve(import.meta.dirname, './src/utils'),
      '@hooks': path.resolve(import.meta.dirname, './src/hooks'),
      '@constants': path.resolve(import.meta.dirname, './src/constants'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api/v1': {
        target: 'http://localhost:9080',
        changeOrigin: true,
      },
    },
    // SPA fallback: serve index.html for all non-API, non-static routes
    // so that deep links like /notes/folder/note.md work correctly
    historyApiFallback: true,
  },
});
