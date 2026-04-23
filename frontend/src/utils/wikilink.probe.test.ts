/**
 * PROBE TEST: Verified how @tiptap/suggestion's findSuggestionMatch handles different char configs.
 * Uses findSuggestionMatch directly (exported from @tiptap/suggestion) for reliable results.
 *
 * PROBE RESULTS (v0.7.4 development):
 * - char:'[[' works at findSuggestionMatch level but causes bracket deletion in real browser input
 * - char:'[' with allowedPrefixes:['['] is BROKEN - matches single '[' at paragraph start
 *   because the prefix regex ^[\[\0]?$ matches the empty-string case
 * - char:'[' with allowedPrefixes:null + allow() callback is the CORRECT approach
 * - With char:'[', range covers only second bracket; command must extend deletion by -1
 *
 * Per Code Guidelines: 'Always check library functionality before implementing. Do NOT assume.'
 */

import { describe, it, expect } from 'vitest';
import { findSuggestionMatch } from '@tiptap/suggestion';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Extension } from '@tiptap/core';
import { Suggestion } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { SuggestionProps, SuggestionKeyDownProps } from '@tiptap/suggestion';

/**
 * Helper: Create an editor and resolve position at the very end of text content.
 */
function resolveAtEnd(content: string) {
  const editor = new Editor({
    extensions: [StarterKit],
    content: `<p>${content}</p>`,
  });
  const doc = editor.state.doc;
  const textLength = content.length;
  const $position = doc.resolve(1 + textLength);
  editor.destroy();
  return $position;
}

describe('findSuggestionMatch direct probing', () => {
  describe('char: "[[" (previous broken approach)', () => {
    it('should NOT match a single [', () => {
      const $position = resolveAtEnd('[');
      const result = findSuggestionMatch({
        char: '[[',
        allowedPrefixes: [' '],
        $position,
      } as any);
      expect(result).toBeNull();
    });

    it('should match [[ with default allowedPrefixes', () => {
      const $position = resolveAtEnd('[[');
      const result = findSuggestionMatch({
        char: '[[',
        allowedPrefixes: [' '],
        $position,
      } as any);
      expect(result).not.toBeNull();
      if (result) {
        expect(result.query).toBe('');
        expect(result.text).toBe('[[');
      }
    });

    it('should NOT match [[ when prefix is a letter (default allowedPrefixes)', () => {
      const $position = resolveAtEnd('a[[');
      const result = findSuggestionMatch({
        char: '[[',
        allowedPrefixes: [' '],
        $position,
      } as any);
      expect(result).toBeNull();
    });
  });

  describe('char: "[" with allowedPrefixes: ["["] (previous broken approach)', () => {
    it('BUG: matches single [ at start despite allowedPrefixes', () => {
      const $position = resolveAtEnd('[');
      const result = findSuggestionMatch({
        char: '[',
        allowedPrefixes: ['['],
        $position,
      } as any);
      // BUG: allowedPrefixes:['['] with prefix regex ^[\[\0]?$ matches empty string
      // So a single '[' at paragraph start IS matched (should be null)
      expect(result).not.toBeNull(); // Documents the BUG
    });

    it('should match the second [ in [[ (prefix is [)', () => {
      const $position = resolveAtEnd('[[');
      const result = findSuggestionMatch({
        char: '[',
        allowedPrefixes: ['['],
        $position,
      } as any);
      expect(result).not.toBeNull();
      if (result) {
        expect(result.range.from).toBe(2); // Only second bracket
        expect(result.text).toBe('[');
      }
    });

    it('should NOT match [ after a letter', () => {
      const $position = resolveAtEnd('a[');
      const result = findSuggestionMatch({
        char: '[',
        allowedPrefixes: ['['],
        $position,
      } as any);
      expect(result).toBeNull();
    });
  });

  describe('char: "[" with allowedPrefixes: null (v0.7.4 approach)', () => {
    it('matches [ after any character when allowedPrefixes is null', () => {
      const $position = resolveAtEnd('a[');
      const result = findSuggestionMatch({
        char: '[',
        allowedPrefixes: null,
        $position,
      } as any);
      expect(result).not.toBeNull();
    });
  });

  describe('Range comparison: char:"[[" vs char:"[" with allowedPrefixes', () => {
    it('char:"[[" range includes both brackets; char:"[" range only second', () => {
      const content = '[[Note';

      const $pos1 = resolveAtEnd(content);
      const result1 = findSuggestionMatch({
        char: '[[',
        allowedPrefixes: [' '],
        $position: $pos1,
      } as any);

      const $pos2 = resolveAtEnd(content);
      const result2 = findSuggestionMatch({
        char: '[',
        allowedPrefixes: ['['],
        $position: $pos2,
      } as any);

      expect(result1).not.toBeNull();
      expect(result2).not.toBeNull();

      if (result1 && result2) {
        // char:'[[' range starts at position 1 (both brackets)
        // char:'[' range starts at position 2 (second bracket only)
        expect(result1.range.from).toBe(1);
        expect(result2.range.from).toBe(2);
        expect(result1.range.from).toBe(result2.range.from - 1);
      }
    });
  });

  describe('DOM-attached editor: suggestion activation', () => {
    it('char:"[" with allowedPrefixes:["[", " "] activates on [[ via view dispatch', async () => {
      // jsdom is available in vitest jsdom environment
      const element = document.createElement('div');
      document.body.appendChild(element);

      interface SuggestionEvents {
        starts: number;
        lastQuery: string | null;
        lastRange: { from: number; to: number } | null;
      }

      const events: SuggestionEvents = {
        starts: 0,
        lastQuery: null,
        lastRange: null,
      };

      const pluginKey = new PluginKey('probe-dom-test');

      const editor = new Editor({
        element,
        extensions: [
          StarterKit,
          Extension.create({
            name: 'probe-dom',
            addProseMirrorPlugins() {
              return [
                Suggestion({
                  editor: this.editor,
                  pluginKey,
                  char: '[',
                  allowedPrefixes: ['[', ' '],
                  items: () => [{ name: 'TestNote' }],
                  render: () => ({
                    onStart: (props: SuggestionProps) => {
                      events.starts++;
                      events.lastQuery = props.query;
                      events.lastRange = props.range;
                    },
                    onUpdate: (_props: SuggestionProps) => {},
                    onKeyDown: (_props: SuggestionKeyDownProps) => false,
                    onExit: () => {},
                  }),
                }),
              ];
            },
          }),
        ],
        content: '<p></p>',
      });

      // Type first [
      const tr1 = editor.state.tr.insertText('[');
      editor.view.dispatch(tr1);

      // Type second [
      const tr2 = editor.state.tr.insertText('[');
      editor.view.dispatch(tr2);

      // Check plugin state directly
      const pluginState = pluginKey.getState(editor.state);
      expect(pluginState.active).toBe(true);
      expect(pluginState.range.from).toBe(2); // Second bracket position

      editor.destroy();
      document.body.removeChild(element);
    });
  });
});
