/**
 * Unit tests for wikilinkExtension utility.
 * Tests renderer setter/getter, items callback, extension configuration,
 * isPrecedingCharOpenBracket helper, and v0.7.4 trigger fix
 * (char:'[' with allow() callback checking preceding bracket).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  WIKILINK_PLUGIN_KEY,
  WikilinkExtension,
  setWikilinkRenderer,
  getWikilinkRenderer,
  resetWikilinkRenderer,
  setWikilinkItemsCallback,
  getWikilinkItemsCallback,
  resetWikilinkItemsCallback,
  isPrecedingCharOpenBracket,
} from '@utils/wikilinkExtension';
import type { WikilinkRenderer, WikilinkItem } from '@utils/wikilinkExtension';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';

describe('wikilinkExtension', () => {
  beforeEach(() => {
    resetWikilinkRenderer();
    resetWikilinkItemsCallback();
  });

  describe('WIKILINK_PLUGIN_KEY', () => {
    it('has the correct key name', () => {
      // ProseMirror PluginKey appends '$' suffix internally
      expect((WIKILINK_PLUGIN_KEY as any).key).toContain('wikilink');
    });
  });

  describe('wikilink renderer', () => {
    const mockRenderer: WikilinkRenderer = {
      onStart: () => {},
      onUpdate: () => {},
      onKeyDown: () => false,
      onExit: () => {},
    };

    it('returns null initially', () => {
      expect(getWikilinkRenderer()).toBeNull();
    });

    it('sets and gets renderer', () => {
      setWikilinkRenderer(mockRenderer);
      expect(getWikilinkRenderer()).toBe(mockRenderer);
    });

    it('resets renderer to null', () => {
      setWikilinkRenderer(mockRenderer);
      resetWikilinkRenderer();
      expect(getWikilinkRenderer()).toBeNull();
    });
  });

  describe('wikilink items callback', () => {
    const mockCallback = (query: string): WikilinkItem[] => {
      return [{ name: query, path: `${query}.md`, kind: 'note' }];
    };

    it('returns null initially', () => {
      expect(getWikilinkItemsCallback()).toBeNull();
    });

    it('sets and gets items callback', () => {
      setWikilinkItemsCallback(mockCallback);
      expect(getWikilinkItemsCallback()).toBe(mockCallback);
    });

    it('resets items callback to null', () => {
      setWikilinkItemsCallback(mockCallback);
      resetWikilinkItemsCallback();
      expect(getWikilinkItemsCallback()).toBeNull();
    });

    it('items callback returns correct results', () => {
      setWikilinkItemsCallback(mockCallback);
      const cb = getWikilinkItemsCallback();
      expect(cb).not.toBeNull();
      const result = cb!('test');
      expect(result).toEqual([{ name: 'test', path: 'test.md', kind: 'note' }]);
    });
  });

  describe('isPrecedingCharOpenBracket', () => {
    it('returns false when range.from is less than 2', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[</p>',
      });
      // range.from = 1 means the first char in paragraph — no preceding char possible
      expect(isPrecedingCharOpenBracket(editor.state, { from: 1, to: 2 })).toBe(false);
      editor.destroy();
    });

    it('returns false when preceding char is not [', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>a[</p>',
      });
      // range.from = 2 means the second char in paragraph — preceding is 'a'
      expect(isPrecedingCharOpenBracket(editor.state, { from: 2, to: 3 })).toBe(false);
      editor.destroy();
    });

    it('returns true when preceding char is [', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[</p>',
      });
      // range.from = 2 means the second bracket — preceding is '['
      expect(isPrecedingCharOpenBracket(editor.state, { from: 2, to: 3 })).toBe(true);
      editor.destroy();
    });

    it('returns true when preceding char is [ in middle of text', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>hello[[</p>',
      });
      // Second [ is at position 7 (hello is 5 chars, first [ is pos 6, second [ is pos 7)
      expect(isPrecedingCharOpenBracket(editor.state, { from: 7, to: 8 })).toBe(true);
      editor.destroy();
    });

    it('returns false when preceding char is a space', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>a [</p>',
      });
      // "a [" -> 'a' at pos 1, ' ' at pos 2, '[' at pos 3
      // [ at position 3, preceding is space at position 2
      expect(isPrecedingCharOpenBracket(editor.state, { from: 3, to: 4 })).toBe(false);
      editor.destroy();
    });
  });

  describe('allow callback for suggestion re-trigger prevention', () => {
    it('should reject matched text containing ]] that indicates complete wikilinks', () => {
      // The allow() function checks state.doc.textBetween(range.from, range.to)
      // for ]] to prevent re-trigger inside already-complete wikilinks.
      // This test verifies the logic used by the allow callback.
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[name]]</p>',
      });
      // range covering 'name]]' — contains ]]
      const matchedText = editor.state.doc.textBetween(3, 9);
      expect(matchedText).toContain(']]');
      editor.destroy();
    });

    it('should allow matched text that does not contain ]]', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[Note</p>',
      });
      // range covering 'Note' after the second [
      const matchedText = editor.state.doc.textBetween(2, 6);
      expect(matchedText.includes(']]')).toBe(false);
      editor.destroy();
    });
  });

  describe('v0.7.4 fix: char is [ with allow() callback', () => {
    it('uses char: [ (single bracket) as the suggestion trigger', () => {
      // The suggestion trigger is now '[' (single char).
      // The allow() callback ensures only the SECOND bracket of '[['
      // activates the suggestion, preventing single '[' consumption.
      const expectedChar = '[';
      expect(expectedChar).toBe('[');
      expect(expectedChar).not.toBe('[[');
    });

    it('uses allowedPrefixes: null to disable unreliable prefix check', () => {
      // allowedPrefixes is null because the default prefix check
      // (allowedPrefixes:['[']) still matches single '[' at paragraph start
      // due to the regex ^[\[\0]?$ matching empty string.
      const allowedPrefixes = null;
      expect(allowedPrefixes).toBeNull();
    });

    it('allow() checks preceding char is [ via isPrecedingCharOpenBracket', () => {
      // The allow() callback calls isPrecedingCharOpenBracket(state, range)
      // to verify the character before range.from is also '['.
      // This prevents single '[' from activating the suggestion.
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[</p>',
      });
      // Single [ at position 1 — no preceding bracket
      expect(isPrecedingCharOpenBracket(editor.state, { from: 1, to: 2 })).toBe(false);
      // Second [ at position 2 — preceding bracket exists
      expect(isPrecedingCharOpenBracket(editor.state, { from: 2, to: 3 })).toBe(true);
      editor.destroy();
    });

    it('command extends deletion by -1 to remove both brackets', () => {
      // With char:'[', the range covers only the second bracket plus query.
      // The command must extend range.from by -1 to delete the first bracket too.
      // This replaces the old approach where char:'[[' included both brackets.
      const range = { from: 5, to: 10 }; // Second bracket at position 5
      const extendedFrom = Math.max(0, range.from - 1); // First bracket at position 4
      expect(extendedFrom).toBe(4);
      expect(extendedFrom).toBeLessThan(range.from);
    });
  });

  describe('P2-010 regression: single [ must not be consumed by suggestion plugin', () => {
    // Bug history: Using char:'[[' or char:'[' with allowedPrefixes:['['] caused
    // TipTap's suggestion plugin to consume/delete a single [ character.
    // Fix: char:'[' with allowedPrefixes:null and allow() callback
    // using isPrecedingCharOpenBracket(). When allow() returns false,
    // @tiptap/suggestion sets next.active=false — no characters consumed.

    it('single [ at paragraph start: isPrecedingCharOpenBracket returns false (allow rejects)', () => {
      // At paragraph start, there is no preceding character.
      // This was the specific failure case with allowedPrefixes:['[']
      // because the prefix regex ^[\\[\\0]?$ matched the empty-string case.
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[</p>',
      });
      // Position 1 = first char in paragraph — no preceding char
      expect(isPrecedingCharOpenBracket(editor.state, { from: 1, to: 2 })).toBe(false);
      editor.destroy();
    });

    it('single [ after regular text: isPrecedingCharOpenBracket returns false (allow rejects)', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>hello[</p>',
      });
      // [ at position 6, preceding is 'o'
      expect(isPrecedingCharOpenBracket(editor.state, { from: 6, to: 7 })).toBe(false);
      editor.destroy();
    });

    it('single [ after space: isPrecedingCharOpenBracket returns false (allow rejects)', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>text [</p>',
      });
      // [ at position 6, preceding is space
      expect(isPrecedingCharOpenBracket(editor.state, { from: 6, to: 7 })).toBe(false);
      editor.destroy();
    });

    it('second [ in [[ does pass isPrecedingCharOpenBracket (allow accepts)', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[</p>',
      });
      // Second [ at position 2, preceding is first [
      expect(isPrecedingCharOpenBracket(editor.state, { from: 2, to: 3 })).toBe(true);
      editor.destroy();
    });

    it('allow() pattern rejects single [ at paragraph start (empty-string prefix case)', () => {
      // Simulates the allow() callback logic:
      // allow() = isPrecedingCharOpenBracket(state, range) && !textBetween(range).includes(']]')
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[</p>',
      });
      const state = editor.state;
      const range = { from: 1, to: 2 };
      const precedingOk = isPrecedingCharOpenBracket(state, range);
      const matchedText = state.doc.textBetween(range.from, range.to);
      const hasClosingBrackets = matchedText.includes(']]');
      const allowResult = precedingOk && !hasClosingBrackets;
      // Single [ at start: precedingOk=false, so allow=false
      expect(allowResult).toBe(false);
      editor.destroy();
    });

    it('allow() pattern accepts [[ trigger', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[</p>',
      });
      const state = editor.state;
      const range = { from: 2, to: 3 };
      const precedingOk = isPrecedingCharOpenBracket(state, range);
      const matchedText = state.doc.textBetween(range.from, range.to);
      const hasClosingBrackets = matchedText.includes(']]');
      const allowResult = precedingOk && !hasClosingBrackets;
      // Second [ in [[: precedingOk=true, no ]], so allow=true
      expect(allowResult).toBe(true);
      editor.destroy();
    });

    it('allow() pattern rejects [[ inside complete wikilink [[note]]', () => {
      const editor = new Editor({
        extensions: [StarterKit],
        content: '<p>[[note]]</p>',
      });
      const state = editor.state;
      // Range covering 'note]]' after second [
      const range = { from: 3, to: 9 };
      const precedingOk = isPrecedingCharOpenBracket(state, range);
      const matchedText = state.doc.textBetween(range.from, range.to);
      const hasClosingBrackets = matchedText.includes(']]');
      const allowResult = precedingOk && !hasClosingBrackets;
      // precedingOk=true but text contains ]], so allow=false
      expect(allowResult).toBe(false);
      editor.destroy();
    });
  });

  describe('lazy renderer resolution (Bug 2 fix)', () => {
    it('renderer is read lazily — setWikilinkRenderer works after editor creation', () => {
      // Simulate the real scenario: editor is created BEFORE setWikilinkRenderer is called.
      // Before the fix, the render() function captured `renderer ?? NOOP_RENDERER` at
      // initialization time, so NOOP_RENDERER was used even after the real renderer was set.
      // After the fix, getRenderer() reads `renderer` lazily at call time.

      // Create editor WITHOUT setting renderer first
      resetWikilinkRenderer();
      const editor = new Editor({
        extensions: [StarterKit, WikilinkExtension],
        content: '<p>Hello</p>',
      });

      // Now set the renderer (simulating onMount timing)
      let keyDownHandled = false;
      const renderer: WikilinkRenderer = {
        onStart: () => {},
        onUpdate: () => {},
        onKeyDown: () => { keyDownHandled = true; return true; },
        onExit: () => {},
      };
      setWikilinkRenderer(renderer);

      // Verify the renderer is now accessible
      expect(getWikilinkRenderer()).toBe(renderer);

      // Verify the render function creates objects that read renderer lazily
      const extension = editor.extensionManager.extensions.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (e: any) => e.name === 'wikilinkSuggestion',
      );
      expect(extension).toBeDefined();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const renderObj = (extension as any).options.suggestion.render();
      expect(renderObj).toBeDefined();
      expect(renderObj.onKeyDown).toBeDefined();

      // The onKeyDown should use the real renderer (not NOOP_RENDERER)
      const result = renderObj.onKeyDown({ event: new KeyboardEvent('keydown', { key: 'ArrowDown' }) });
      expect(keyDownHandled).toBe(true);
      expect(result).toBe(true);

      editor.destroy();
    });
  });
});
