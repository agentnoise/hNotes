import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'path';

export default defineConfig({
  plugins: [svelte()],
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
    // svelte-tiptap mounts node-view components via `mount()` from `svelte`.
    // Under vitest the default conditions resolve `svelte` to its server
    // entry, which throws `lifecycle_function_unavailable` when mounting.
    // Forcing browser conditions in test runs uses the client build instead.
    conditions: ['browser'],
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
});
