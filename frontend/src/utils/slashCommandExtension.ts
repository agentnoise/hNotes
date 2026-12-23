/**
 * SlashCommand TipTap extension for the hnotes editor.
 * Uses @tiptap/suggestion to detect `/` triggers, filter commands,
 * and execute selected formatting actions.
 *
 * Pure TypeScript — no Svelte dependencies.
 * The render callback is injected via setSlashCommandRenderer()
 * from a Svelte context (NoteEditor.svelte), maintaining the
 * separation between pure TS utils and Svelte-aware code.
 */

import { Extension } from '@tiptap/core';
import { Suggestion } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { SlashCommandItem } from '@utils/slashCommandItems';
import { filterSlashCommands } from '@utils/slashCommandItems';

/** Plugin key for the slash command suggestion plugin */
export const SLASH_COMMAND_PLUGIN_KEY = new PluginKey('slashCommand');

/**
 * Render callback interface for the slash command menu.
 * Must be implemented by a Svelte component to bridge the
 * ProseMirror suggestion plugin with Svelte reactive state.
 */
export interface SlashCommandRenderer {
  onStart: (props: {
    /** What was typed after the `/`. */
    query?: string;
    items: SlashCommandItem[];
    command: (props: SlashCommandItem) => void;
    decorationNode: Element | null;
  }) => void;
  onUpdate: (props: {
    query?: string;
    items: SlashCommandItem[];
    command: (props: SlashCommandItem) => void;
    decorationNode: Element | null;
  }) => void;
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
  onExit: () => void;
}

/** Module-level renderer — set from Svelte context via setSlashCommandRenderer() */
let renderer: SlashCommandRenderer | null = null;

/**
 * Set the slash command renderer from a Svelte context.
 * This bridges the pure-TS extension with the Svelte reactive store.
 * Called once in NoteEditor.svelte's onMount.
 *
 * @param newRenderer - The renderer implementation (typically reads/writes slashMenu.svelte.ts store)
 */
export function setSlashCommandRenderer(newRenderer: SlashCommandRenderer): void {
  renderer = newRenderer;
}

/**
 * Get the current renderer (for testing).
 * Returns null if no renderer has been set.
 */
export function getSlashCommandRenderer(): SlashCommandRenderer | null {
  return renderer;
}

/**
 * Reset the renderer (for testing cleanup).
 */
export function resetSlashCommandRenderer(): void {
  renderer = null;
}

/** Default no-op renderer for when no Svelte context is available (e.g., in tests) */
const NOOP_RENDERER: SlashCommandRenderer = {
  onStart: () => {},
  onUpdate: () => {},
  onKeyDown: () => false,
  onExit: () => {},
};

/**
 * SlashCommand extension — adds `/` trigger menu to the TipTap editor.
 *
 * When the user types `/` at the start of a line or after whitespace,
 * a floating menu appears with formatting commands. Typing after the `/`
 * filters the list. Selecting a command (Enter/click) executes it.
 */
export const SlashCommandExtension = Extension.create({
  name: 'slashCommand',
  /** Higher than StarterKit (100) so the Suggestion plugin's handleKeyDown
   *  runs BEFORE Gapcursor/Keymap consume ArrowUp/ArrowDown. */
  priority: 200,

  addOptions() {
    return {
      suggestion: {
        char: '/',
        pluginKey: SLASH_COMMAND_PLUGIN_KEY,
        /**
         * Only trigger at line start or after whitespace.
         * Prevents false triggers in the middle of words or URLs.
         */
        allowedPrefixes: [' ', ''],
        /**
         * Return filtered items based on the query typed after `/`.
         */
        items: ({ query }: { query: string }): SlashCommandItem[] => {
          return filterSlashCommands(query);
        },
        /**
         * Execute the selected command.
         * Called when the user presses Enter or clicks a menu item.
         */
        command: ({
          editor,
          range,
          props,
        }: {
          editor: import('@tiptap/core').Editor;
          range: { from: number; to: number };
          props: SlashCommandItem;
        }) => {
          props.action({ editor, range });
        },
        /**
         * Render — delegates to the injected renderer.
         * If no renderer is set (e.g., in unit tests), uses no-ops.
         *
         * IMPORTANT: The renderer is read lazily (via getRenderer()) instead
         * of being captured at render() call time. This is because setSlashCommandRenderer()
         * is called in Svelte's onMount, which runs AFTER the TipTap editor is created
         * (in an $effect). If renderer were captured at render() time, it would be null
         * and onKeyDown would always return false, causing arrow keys to scroll instead
         * of navigating menu items.
         */
        render: () => {
          const getRenderer = (): SlashCommandRenderer => renderer ?? NOOP_RENDERER;
          return {
            onStart: (props: {
              items: SlashCommandItem[];
              command: (props: SlashCommandItem) => void;
              decorationNode: Element | null;
            }) => {
              getRenderer().onStart(props);
            },
            onUpdate: (props: {
              items: SlashCommandItem[];
              command: (props: SlashCommandItem) => void;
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
