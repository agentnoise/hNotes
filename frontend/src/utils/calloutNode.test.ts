/**
 * Callout blocks — marker parsing, markdown round trip (exact, so opening a
 * note never rewrites it), and the editing commands.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createHnotesEditor, getMarkdownFromEditor, getHnotesExtensions } from '@utils/editorConfig';
import {
  parseCalloutMarker,
  formatCalloutMarker,
  calloutStyle,
  calloutDefaultTitle,
} from '@utils/calloutNode';

let editor: ReturnType<typeof createHnotesEditor> | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function load(md: string) {
  editor = createHnotesEditor(md);
  return editor;
}

function callouts(e: ReturnType<typeof createHnotesEditor>) {
  const out: { type: string; fold: string; title: string; text: string; children: number }[] = [];
  e.state.doc.descendants((node) => {
    if (node.type.name === 'callout') {
      out.push({ ...(node.attrs as { type: string; fold: string; title: string }), text: node.textContent, children: node.childCount });
    }
  });
  return out;
}

const roundTrip = (md: string) => getMarkdownFromEditor(load(md));

describe('callout marker', () => {
  it('parses type, fold marker and title', () => {
    expect(parseCalloutMarker('[!summary] Chapter 3')).toEqual({ type: 'summary', fold: '', title: 'Chapter 3' });
    expect(parseCalloutMarker('[!NOTE]-')).toEqual({ type: 'NOTE', fold: '-', title: '' });
    expect(parseCalloutMarker('[!tip]+ Keep open')).toEqual({ type: 'tip', fold: '+', title: 'Keep open' });
  });

  it('rejects lines that are not markers', () => {
    expect(parseCalloutMarker('[note] x')).toBeNull();
    expect(parseCalloutMarker('[!] x')).toBeNull();
    expect(parseCalloutMarker('text [!note]')).toBeNull();
    expect(parseCalloutMarker('[!note]title-without-space')).toBeNull();
  });

  it('formats back to the same line', () => {
    for (const line of ['[!summary] Chapter 3', '[!NOTE]-', '[!tip]+ Keep open', '[!warning]']) {
      expect(formatCalloutMarker(parseCalloutMarker(line)!)).toBe(line);
    }
  });

  it('maps aliases and unknown types to a style', () => {
    expect(calloutStyle('Summary')).toBe('summary');
    expect(calloutStyle('tldr')).toBe('summary');
    expect(calloutStyle('bug')).toBe('danger');
    expect(calloutStyle('whatever')).toBe('note');
    expect(calloutDefaultTitle('SUMMARY')).toBe('Summary');
  });
});

describe('callout markdown', () => {
  it('is registered', () => {
    expect(getHnotesExtensions().map((e) => e.name)).toContain('callout');
  });

  it('parses a callout with a title and body', () => {
    const e = load('> [!summary] Chapter 3\n> Debt came before money.\n');
    expect(callouts(e)).toEqual([
      { type: 'summary', fold: '', title: 'Chapter 3', text: 'Debt came before money.', children: 1 },
    ]);
  });

  it('round-trips exactly', () => {
    const cases = [
      '> [!summary] Chapter 3\n> Debt came before money.',
      '> [!note]\n> Untitled callout.',
      '> [!NOTE]- Folded, spelled in caps\n> Body.',
      '> [!tip] Two paragraphs\n> First.\n>\n> Second with **bold** and a [[Wikilink]].',
      '> [!warning] With a list\n> - one\n> - two',
      '> [!example] Unknown-to-picker type\n> Kept as written.',
      'Before.\n\n> [!info] Middle\n> Body.\n\nAfter.',
    ];
    for (const md of cases) {
      expect(roundTrip(md), md).toBe(md);
    }
  });

  it('leaves ordinary blockquotes alone', () => {
    const e = load('> Just a quote.\n');
    expect(callouts(e)).toEqual([]);
    expect(getMarkdownFromEditor(e)).toBe('> Just a quote.');
  });

  it('keeps a quote that merely mentions a marker mid-line as a quote', () => {
    const e = load('> See [!note] below.\n');
    expect(callouts(e)).toEqual([]);
  });

  it('a callout with only a marker line still gets an editable paragraph', () => {
    const e = load('> [!question] Open question\n');
    const [c] = callouts(e);
    expect(c.title).toBe('Open question');
    expect(c.children).toBe(1);
  });

  it('nests inside a callout', () => {
    const md = '> [!note] Outer\n> Text.\n>\n> > [!tip] Inner\n> > Nested.';
    const e = load(md);
    expect(callouts(e).map((c) => c.type)).toEqual(['note', 'tip']);
    expect(getMarkdownFromEditor(e)).toBe(md);
  });

  it('serializes a title with markdown-looking characters verbatim', () => {
    const md = '> [!summary] Ch. 3 — *Debt* & [money]\n> Body.';
    expect(roundTrip(md)).toBe(md);
  });
});

describe('callout commands', () => {
  it('setCallout wraps the current paragraph', () => {
    const e = load('A thought.');
    e.chain().setTextSelection(2).setCallout('summary').run();
    expect(callouts(e)).toEqual([{ type: 'summary', fold: '', title: '', text: 'A thought.', children: 1 }]);
    expect(getMarkdownFromEditor(e)).toBe('> [!summary]\n> A thought.');
  });

  it('unsetCallout keeps the text', () => {
    const e = load('> [!note] T\n> Keep me.');
    e.chain().setTextSelection(3).unsetCallout().run();
    expect(callouts(e)).toEqual([]);
    expect(getMarkdownFromEditor(e)).toBe('Keep me.');
  });

  it('Enter on an empty last paragraph leaves the callout', () => {
    const e = load('> [!note] T\n> Body.');
    // Put the cursor at the end of "Body." and press Enter twice.
    const end = e.state.doc.child(0).nodeSize - 2;
    e.commands.setTextSelection(end);
    const press = () => e.view.someProp('handleKeyDown', (f: any) => f(e.view, new KeyboardEvent('keydown', { key: 'Enter' })));
    press();
    press();
    expect(callouts(e)[0].children).toBe(1);
    expect(e.state.selection.$from.depth).toBe(1); // in a top-level paragraph after the callout
    e.commands.insertContent('Outside.');
    expect(getMarkdownFromEditor(e)).toBe('> [!note] T\n> Body.\n\nOutside.');
  });
});
