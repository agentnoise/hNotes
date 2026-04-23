/**
 * Type declarations for tiptap-markdown package.
 * The package does not ship its own .d.ts files,
 * so we declare the module here.
 *
 * NOTE: We intentionally do NOT augment @tiptap/core's Storage
 * interface because `declare module '@tiptap/core'` in a .d.ts
 * file replaces the module instead of augmenting it when
 * `moduleResolution: 'bundler'` is used. Instead, we use
 * type assertions in code where we access editor.storage.markdown.
 */
declare module 'tiptap-markdown' {
  import type { Extension } from '@tiptap/core';

  interface MarkdownOptions {
    html?: boolean;
    transformPastedText?: boolean;
    transformCopiedText?: boolean;
    breakNodes?: boolean;
    transformHardBreaks?: boolean;
  }

  const Markdown: Extension<MarkdownOptions>;
  export { Markdown };
}
