/**
 * Wikilink TipTap extension for the hnotes editor.
 * Uses @tiptap/suggestion to detect `[[` triggers, search existing note names,
 * and insert wikilink marks on selection.
 *
 * Trigger strategy (v0.7.4 fix):
 * Uses `char: '['` with `allowedPrefixes: null` and an `allow()` callback
 * that checks if the character immediately before the matched range is also '['.
 * This ensures the suggestion only activates on the SECOND bracket of `[[`,
 * preventing a single `[` from being consumed by the suggestion plugin.
 *
 * Previous approaches that failed:
 * - char:'[' + allowedPrefixes:['['] — still matches single '[' at paragraph start
 *   because the prefix regex ^[\[\0]?$ matches the empty-string case.
 * - char:'[[' — while findSuggestionMatch handles this, real browser keyboard
 *   input can cause the second bracket to be deleted due to decoration/IME issues.
 *
 * The range covers only the second `[` plus any query text, so the command
 * extends deletion by -1 (range.from - 1) to also remove the first `[`.
 *
 * When a note is selected from the autocomplete, the command deletes both
 * brackets plus the query, then inserts the note name with a WikilinkMark
 * applied for proper round-trip serialization as `[[target]]` in markdown.
 *
 * Pure TypeScript — no Svelte dependencies.
 * The render callback is injected via setWikilinkRenderer()
 * from a Svelte context (NoteEditor.svelte), maintaining the
 * separation between pure TS utils and Svelte-aware code.
 */

import { Extension } from '@tiptap/core';
import { Suggestion } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { stripKnownExtension } from '@utils/wikilinkResolver';

/** Plugin key for the wikilink suggestion plugin */
export const WIKILINK_PLUGIN_KEY = new PluginKey('wikilink');

export type WikilinkItemKind = 'note' | 'database' | 'whiteboard';

/**
 * Wikilink autocomplete item — represents a note that can be linked.
 */
export interface WikilinkItem {
  /** Display name (without extension) */
  name: string;
  /** Full file path (e.g., "folder/note.md") */
  path: string;
  /** File type for icon differentiation */
  kind: WikilinkItemKind;
}

/**
 * Render callback interface for the wikilink menu.
 * Must be implemented by a Svelte component to bridge the
 * ProseMirror suggestion plugin with Svelte reactive state.
 */
export interface WikilinkRenderer {
  onStart: (props: {
    items: WikilinkItem[];
    command: (props: WikilinkItem) => void;
    decorationNode: Element | null;
  }) => void;
  onUpdate: (props: {
    items: WikilinkItem[];
    command: (props: WikilinkItem) => void;
    decorationNode: Element | null;
  }) => void;
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
  onExit: () => void;
}

/** Module-level renderer — set from Svelte context via setWikilinkRenderer() */
let renderer: WikilinkRenderer | null = null;

/**
 * Set the wikilink renderer from a Svelte context.
 * This bridges the pure-TS extension with the Svelte reactive store.
 * Called once in NoteEditor.svelte's onMount.
 *
 * @param newRenderer - The renderer implementation (typically reads/writes wikilinkMenu.svelte.ts store)
 */
export function setWikilinkRenderer(newRenderer: WikilinkRenderer): void {
  renderer = newRenderer;
}

/**
 * Get the current renderer (for testing).
 * Returns null if no renderer has been set.
 */
export function getWikilinkRenderer(): WikilinkRenderer | null {
  return renderer;
}

/**
 * Reset the renderer (for testing cleanup).
 */
export function resetWikilinkRenderer(): void {
  renderer = null;
}

/** Default no-op renderer for when no Svelte context is available (e.g., in tests) */
const NOOP_RENDERER: WikilinkRenderer = {
  onStart: () => {},
  onUpdate: () => {},
  onKeyDown: () => false,
  onExit: () => {},
};

/**
 * Items callback type — provided by the Svelte context to search notes.
 * Must return filtered note names based on the query typed after `[[`.
 */
let itemsCallback: ((query: string) => WikilinkItem[]) | null = null;

/**
 * Set the items callback for searching notes.
 * Called from NoteEditor.svelte to provide access to the file tree.
 *
 * @param callback - Function that returns filtered note names for a query
 */
export function setWikilinkItemsCallback(callback: (query: string) => WikilinkItem[]): void {
  itemsCallback = callback;
}

/**
 * Get the items callback (for testing).
 */
export function getWikilinkItemsCallback(): ((query: string) => WikilinkItem[]) | null {
  return itemsCallback;
}

/**
 * Reset the items callback (for testing cleanup).
 */
export function resetWikilinkItemsCallback(): void {
  itemsCallback = null;
}

/** Default items callback that returns an empty list */
const DEFAULT_ITEMS_CALLBACK = (_query: string): WikilinkItem[] => [];

/**
 * Check if the character immediately before the suggestion range is '['.
 * This is used by the `allow()` callback to ensure the suggestion only
 * activates on the second bracket of `[[`, not on a single `[`.
 *
 * Exported for unit testing.
 *
 * @param state - The current EditorState (used to read document text)
 * @param range - The suggestion match range (covers the second `[` only)
 * @returns true if the char before range.from is '['
 */
export function isPrecedingCharOpenBracket(
  state: import('@tiptap/pm/state').EditorState,
  range: { from: number; to: number },
): boolean {
  if (range.from < 2) return false; // Need at least 2 positions: first '[' + second '['
  try {
    const charBefore = state.doc.textBetween(
      Math.max(0, range.from - 1),
      range.from,
    );
    return charBefore === '[';
  } catch {
    return false;
  }
}

/**
 * Check if the `[[` is part of a `![[` transclusion (§61) — i.e. the character
 * before the FIRST bracket is `!`. When so, the wikilink suggestion suppresses
 * itself and lets the transclusion node's input rule convert the whole
 * `![[note#section]]` atomically (autocomplete can't carry the `#section`).
 *
 * Exported for unit testing.
 */
export function isTransclusionBang(
  state: import('@tiptap/pm/state').EditorState,
  range: { from: number; to: number },
): boolean {
  // range.from is the second `[`; the first `[` is at range.from - 1, so the
  // `!` would be at range.from - 2.
  if (range.from < 3) return false;
  try {
    return state.doc.textBetween(range.from - 2, range.from - 1) === '!';
  } catch {
    return false;
  }
}

/**
 * Wikilink extension — adds `[[` trigger menu to the TipTap editor.
 *
 * When the user types `[[`, a floating menu appears with note names.
 * Typing after the `[[` filters the list. Selecting a note (Enter/click)
 * deletes both brackets plus the query, then inserts the note name with
 * a WikilinkMark applied at the cursor position.
 *
 * Trigger mechanism (v0.7.4):
 * - `char: '['` — matches any single bracket
 * - `allowedPrefixes: null` — disables the prefix check (which is unreliable
 *   for this use case, as it matches single '[' at paragraph start)
 * - `allow()` callback — only returns true when the character before the
 *   matched range is also '[', ensuring double-bracket activation
 * - Also rejects matched text containing `]]` to prevent re-trigger after
 *   inserting a complete [[name]] wikilink
 */
export const WikilinkExtension = Extension.create({
  name: 'wikilinkSuggestion',
  /** Higher than StarterKit (100) so the Suggestion plugin's handleKeyDown
   *  runs BEFORE Gapcursor/Keymap consume ArrowUp/ArrowDown. */
  priority: 200,

  addOptions() {
    return {
      suggestion: {
        char: '[',
        /**
         * Disable the default prefix check. It's unreliable for multi-char
         * triggers because allowedPrefixes:['['] still matches a single '['
         * at paragraph start (the regex ^[\[\0]?$ matches empty string).
         * Instead, we use the allow() callback for precise control.
         */
        allowedPrefixes: null as string[] | null,
        pluginKey: WIKILINK_PLUGIN_KEY,
        /**
         * Allow callback — determines when the suggestion activates.
         * Two conditions must be met:
         * 1. The character before the matched range must be '[' (i.e., this
         *    is the second bracket of a `[[` sequence)
         * 2. The matched text must NOT contain ']]' (prevents re-trigger
         *    inside an already-complete [[name]] wikilink)
         *
         * Note: allow() does NOT receive a `query` parameter per the
         * @tiptap/suggestion types. We derive the matched text from
         * state.doc.textBetween(range.from, range.to) instead.
         */
        allow: ({
          state,
          range,
        }: {
          editor: import('@tiptap/core').Editor;
          state: import('@tiptap/pm/state').EditorState;
          range: { from: number; to: number };
          isActive?: boolean;
        }): boolean => {
          // Only activate if preceded by another '['
          if (!isPrecedingCharOpenBracket(state, range)) return false;

          // §61: suppress for `![[…]]` transclusions — the input rule handles
          // the whole thing (including any `#section`), which the note-name
          // autocomplete can't.
          if (isTransclusionBang(state, range)) return false;

          // Reject if the matched text contains ]], indicating we're
          // inside an already-complete [[name]] wikilink
          try {
            const matchedText = state.doc.textBetween(range.from, range.to);
            if (matchedText.includes(']]')) return false;
          } catch {
            return false;
          }

          return true;
        },
        /**
         * Execute when a wikilink item is selected.
         * Since char is '[' (single bracket), the range covers only the
         * second `[` plus any query text. We extend deletion by -1 to
         * also remove the first `[`, then insert the note name with
         * a WikilinkMark applied for proper markdown round-trip.
         */
        command: ({
          editor,
          range,
          props,
        }: {
          editor: import('@tiptap/core').Editor;
          range: { from: number; to: number };
          props: WikilinkItem;
        }) => {
          // Extend range by -1 to delete both brackets
          // range.from points to the second '[', so range.from-1 is the first '['
          const extendedFrom = Math.max(0, range.from - 1);
          // Store the full workspace path (extension stripped) as the target so
          // the link resolves to THIS specific item, not the first tree node
          // that happens to share its name. The display text stays the short
          // name; serialization emits `[[path|name]]` when they differ and a
          // clean `[[name]]` when they don't (see WikilinkMark).
          const target = stripKnownExtension(props.path);
          editor
            .chain()
            .focus()
            .deleteRange({ from: extendedFrom, to: range.to })
            .insertContent({
              type: 'text',
              text: props.name,
              marks: [{ type: 'wikilink', attrs: { target } }],
            })
            .run();
        },
        /**
         * Return filtered note names based on the query typed after `[[`.
         */
        items: ({ query }: { query: string }): WikilinkItem[] => {
          const cb = itemsCallback ?? DEFAULT_ITEMS_CALLBACK;
          return cb(query);
        },
        /**
         * Render — delegates to the injected renderer.
         * If no renderer is set (e.g., in unit tests), uses no-ops.
         *
         * IMPORTANT: The renderer is read lazily (via getRenderer()) instead
         * of being captured at render() call time. This is because setWikilinkRenderer()
         * is called in Svelte's onMount, which runs AFTER the TipTap editor is created
         * (in an $effect). If renderer were captured at render() time, it would be null
         * and onKeyDown would always return false, causing arrow keys to scroll instead
         * of navigating menu items.
         */
        render: () => {
          const getRenderer = (): WikilinkRenderer => renderer ?? NOOP_RENDERER;
          return {
            onStart: (props: {
              items: WikilinkItem[];
              command: (props: WikilinkItem) => void;
              decorationNode: Element | null;
            }) => {
              getRenderer().onStart(props);
            },
            onUpdate: (props: {
              items: WikilinkItem[];
              command: (props: WikilinkItem) => void;
              decorationNode: Element | null;
            }) => {
              getRenderer().onUpdate(props);
            },
            onKeyDown: ({ event }: { event: KeyboardEvent }) => {
              return getRenderer().onKeyDown({ event });
            },
            onExit: () => {
              getRenderer().onExit();
            },
          };
        },
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ];
  },
});
