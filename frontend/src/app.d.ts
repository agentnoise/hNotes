/// <reference types="svelte" />

// Ensure Svelte compiler recognizes .svelte files as modules
declare module '*.svelte' {
  import type { ComponentType, SvelteComponent } from 'svelte';
  const component: ComponentType<SvelteComponent>;
  export default component;
}

// Node.js module declarations for test files (theme.test.ts)
declare module 'fs' {
  function existsSync(path: string): boolean;
  function readFileSync(path: string, encoding: string): string;
  function readdirSync(dir: string, options: { withFileTypes: true }): Dirent[];
  interface Dirent {
    name: string;
    isDirectory(): boolean;
  }
}

declare module 'path' {
  function resolve(...paths: string[]): string;
  function join(...paths: string[]): string;
  function relative(from: string, to: string): string;
}

declare const __dirname: string;
