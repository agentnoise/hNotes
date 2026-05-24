/**
 * Verifies the DOM-level click handler installed by createHnotesEditor —
 *   data-wikilink anchors  → onWikilinkClick (in-app tab)
 *   plain  [link](url)    → window.open (new browser tab)
 *   anything else          → pass through
 *
 * Invokes the handler directly via `someProp('handleDOMEvents')` because
 * dispatchEvent through jsdom hits ProseMirror's position math
 * (elementFromPoint, which jsdom doesn't implement).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { EditorView } from 'prosemirror-view';
import { createHnotesEditor } from './editorConfig';

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

type ClickHandler = (view: EditorView, event: MouseEvent) => boolean | void;

function getClickHandler(ed: Editor): ClickHandler {
  const handlers = ed.view.someProp('handleDOMEvents') as { click?: ClickHandler } | undefined;
  if (!handlers?.click) throw new Error('handleDOMEvents.click not registered');
  return handlers.click;
}

function clickEventOn(target: HTMLElement): MouseEvent {
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(ev, 'target', { value: target });
  return ev;
}

describe('createHnotesEditor — wikilink click', () => {
  it('a click on a wikilink calls onWikilinkClick, preventDefaults, and reports handled', () => {
    const onClick = vi.fn();
    editor = createHnotesEditor('[[Phase 5]]', undefined, onClick);
    const link = (editor.view.dom as HTMLElement).querySelector('a[data-wikilink]') as HTMLAnchorElement;
    expect(link?.getAttribute('data-wikilink')).toBe('Phase 5');

    const ev = clickEventOn(link);
    const handled = getClickHandler(editor)(editor.view, ev);

    expect(onClick).toHaveBeenCalledWith('Phase 5');
    expect(handled).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('finds the wikilink when the click target is a child inside the anchor', () => {
    const onClick = vi.fn();
    editor = createHnotesEditor('[[Inner]]', undefined, onClick);
    const link = (editor.view.dom as HTMLElement).querySelector('a[data-wikilink]') as HTMLAnchorElement;
    const inner = document.createElement('span');
    inner.textContent = 'x';
    link.appendChild(inner);

    const handled = getClickHandler(editor)(editor.view, clickEventOn(inner));
    expect(onClick).toHaveBeenCalledWith('Inner');
    expect(handled).toBe(true);
  });

  it('a wikilink click does NOT call window.open (in-app only, never a new browser tab)', () => {
    const onClick = vi.fn();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    editor = createHnotesEditor('[[X]]', undefined, onClick);
    const link = (editor.view.dom as HTMLElement).querySelector('a[data-wikilink]') as HTMLAnchorElement;

    getClickHandler(editor)(editor.view, clickEventOn(link));

    expect(onClick).toHaveBeenCalledWith('X');
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('no callback supplied → wikilink click passes through (no throw, no navigation)', () => {
    editor = createHnotesEditor('[[X]]');
    const link = (editor.view.dom as HTMLElement).querySelector('a[data-wikilink]') as HTMLAnchorElement;
    const handled = getClickHandler(editor)(editor.view, clickEventOn(link));
    expect(handled).toBe(false);
  });
});

describe('createHnotesEditor — plain link click', () => {
  it('opens a [link](url) in a new browser tab with noopener,noreferrer', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    editor = createHnotesEditor('[example](https://example.com)');
    const a = (editor.view.dom as HTMLElement).querySelector('a[href="https://example.com"]') as HTMLAnchorElement;
    expect(a).not.toBeNull();

    const ev = clickEventOn(a);
    const handled = getClickHandler(editor)(editor.view, ev);

    expect(openSpy).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
    expect(handled).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    openSpy.mockRestore();
  });

  it('the Link plugin itself is configured NOT to navigate (we own the routing)', () => {
    editor = createHnotesEditor('[x](https://x.test)');
    const linkExt = editor.extensionManager.extensions.find((e) => e.name === 'link');
    expect(linkExt).toBeDefined();
    expect((linkExt!.options as { openOnClick: unknown }).openOnClick).toBe(false);
  });

  it('clicks on plain text (no anchor) are not handled', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    editor = createHnotesEditor('plain paragraph text');
    const para = (editor.view.dom as HTMLElement).querySelector('p') as HTMLElement;

    const handled = getClickHandler(editor)(editor.view, clickEventOn(para));

    expect(handled).toBe(false);
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });
});
