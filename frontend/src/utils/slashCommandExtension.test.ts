/**
 * Unit tests for the SlashCommand TipTap extension.
 * Tests the renderer injection pattern and extension creation.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {
  SlashCommandExtension,
  setSlashCommandRenderer,
  getSlashCommandRenderer,
  resetSlashCommandRenderer,
  SLASH_COMMAND_PLUGIN_KEY,
  type SlashCommandRenderer,
} from '@utils/slashCommandExtension';
import { Markdown } from 'tiptap-markdown';

describe('slashCommandExtension', () => {
  afterEach(() => {
    resetSlashCommandRenderer();
  });

  describe('SlashCommandRenderer injection', () => {
    it('starts with no renderer set', () => {
      resetSlashCommandRenderer();
      expect(getSlashCommandRenderer()).toBeNull();
    });

    it('setSlashCommandRenderer sets the renderer', () => {
      const renderer: SlashCommandRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => false,
        onExit: () => {},
      };
      setSlashCommandRenderer(renderer);
      expect(getSlashCommandRenderer()).toBe(renderer);
    });

    it('resetSlashCommandRenderer clears the renderer', () => {
      const renderer: SlashCommandRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => false,
        onExit: () => {},
      };
      setSlashCommandRenderer(renderer);
      resetSlashCommandRenderer();
      expect(getSlashCommandRenderer()).toBeNull();
    });

    it('renderer can be replaced', () => {
      const renderer1: SlashCommandRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => false,
        onExit: () => {},
      };
      const renderer2: SlashCommandRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => true,
        onExit: () => {},
      };
      setSlashCommandRenderer(renderer1);
      expect(getSlashCommandRenderer()).toBe(renderer1);
      setSlashCommandRenderer(renderer2);
      expect(getSlashCommandRenderer()).toBe(renderer2);
    });
  });

  describe('SlashCommandExtension', () => {
    it('creates an editor with the slash command extension', () => {
      const editor = new Editor({
        extensions: [StarterKit, SlashCommandExtension, Markdown],
        content: '<p>Hello</p>',
      });

      expect(editor).toBeDefined();
      expect(
        editor.extensionManager.extensions.find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => e.name === 'slashCommand',
        ),
      ).toBeDefined();

      editor.destroy();
    });

    it('works without a renderer (noop mode)', () => {
      // No renderer set — extension should not throw
      resetSlashCommandRenderer();
      const editor = new Editor({
        extensions: [StarterKit, SlashCommandExtension, Markdown],
        content: '<p>Hello</p>',
      });

      expect(editor).toBeDefined();
      // The editor should function normally even without a renderer
      editor.commands.insertContent(' world');
      expect(editor.getText()).toContain('Hello');
      expect(editor.getText()).toContain('world');

      editor.destroy();
    });

    it('delegates to the renderer when set', () => {
      const renderer: SlashCommandRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => false,
        onExit: () => {},
      };

      setSlashCommandRenderer(renderer);
      const editor = new Editor({
        extensions: [StarterKit, SlashCommandExtension, Markdown],
        content: '<p>Hello</p>',
      });

      expect(editor).toBeDefined();
      // We can't easily trigger the suggestion plugin in jsdom (no DOM interaction),
      // but we verify the extension is properly configured
      expect(
        editor.extensionManager.extensions.find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => e.name === 'slashCommand',
        ),
      ).toBeDefined();

      editor.destroy();
    });

    it('exports the plugin key', () => {
      expect(SLASH_COMMAND_PLUGIN_KEY).toBeDefined();
      expect((SLASH_COMMAND_PLUGIN_KEY as any).key).toContain('slashCommand');
    });

    it('renderer is read lazily — setSlashCommandRenderer works after editor creation (Bug 2 fix)', () => {
      // Simulate the real scenario: editor is created BEFORE setSlashCommandRenderer is called.
      // Before the fix, the render() function captured `renderer ?? NOOP_RENDERER` at
      // initialization time, so the NOOP_RENDERER was used even after setting the real renderer.
      // After the fix, getRenderer() reads `renderer` lazily at call time.

      // Create editor WITHOUT setting renderer first
      resetSlashCommandRenderer();
      const editor = new Editor({
        extensions: [StarterKit, SlashCommandExtension, Markdown],
        content: '<p>Hello</p>',
      });

      // Now set the renderer (simulating onMount timing)
      let keyDownHandled = false;
      const renderer: SlashCommandRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => { keyDownHandled = true; return true; },
        onExit: () => {},
      };
      setSlashCommandRenderer(renderer);

      // Verify the renderer is now accessible (lazy read)
      expect(getSlashCommandRenderer()).toBe(renderer);

      // The extension should now delegate to the renderer,
      // not the NOOP_RENDERER captured at initialization.
      // We verify by checking the option's render function produces
      // objects that use the current renderer.
      const extension = editor.extensionManager.extensions.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (e: any) => e.name === 'slashCommand',
      );
      expect(extension).toBeDefined();

      // Verify the render function creates objects that read renderer lazily
      // by calling render() and checking the onKeyDown behavior
      const renderObj = (extension as any).options.suggestion.render();
      expect(renderObj).toBeDefined();
      expect(renderObj.onKeyDown).toBeDefined();

      // The onKeyDown should now use the real renderer (not NOOP_RENDERER)
      const result = renderObj.onKeyDown({ event: new KeyboardEvent('keydown', { key: 'ArrowDown' }) });
      expect(keyDownHandled).toBe(true);
      expect(result).toBe(true);

      editor.destroy();
    });

    it('has priority 200 so Suggestion plugin runs before StarterKit keymap', () => {
      // TipTap's ExtensionManager sorts extensions by priority (higher first).
      // With priority 200 > StarterKit's default 100, the Suggestion
      // plugin's handleKeyDown runs BEFORE Gapcursor/Keymap consume
      // ArrowUp/ArrowDown, allowing menu navigation.
      const editor = new Editor({
        extensions: [StarterKit, SlashCommandExtension, Markdown],
        content: '<p>Hello</p>',
      });

      const ext = editor.extensionManager.extensions.find(
        (e: any) => e.name === 'slashCommand',
      );
      expect(ext).toBeDefined();
      // Priority is stored on the extension config, not options
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((ext as any).config.priority).toBe(200);

      editor.destroy();
    });
  });
});
