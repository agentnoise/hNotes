import { describe, it, expect, afterEach } from 'vitest';
import type { Editor } from '@tiptap/core';
import { createHnotesEditor, getMarkdownFromEditor } from './editorConfig';
import { BULLET_TASK_INPUT } from './taskLists';

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function open(markdown = ''): Editor {
  editor = createHnotesEditor(markdown, () => {}, () => false) as unknown as Editor;
  editor.commands.focus('end');
  return editor;
}

/** Type one character at a time through the view, so input rules run. */
function type(e: Editor, text: string): void {
  for (const ch of text) {
    const view = e.view;
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (f) => f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to)));
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to));
  }
}

const md = (e: Editor) => getMarkdownFromEditor(e as never).trim();

describe('TightTaskLists', () => {
  it('saves a tight task list without blank lines', () => {
    expect(md(open('- [ ] One\n- [x] Two\n- [ ] Three\n'))).toBe('- [ ] One\n- [x] Two\n- [ ] Three');
  });

  it('keeps a loose task list loose', () => {
    expect(md(open('- [ ] One\n\n- [ ] Two\n'))).toBe('- [ ] One\n\n- [ ] Two');
  });

  it('keeps tight task lists nested in bullets tight', () => {
    expect(md(open('- Plan\n  - [ ] cut\n  - [ ] sand\n'))).toBe('- Plan\n  - [ ] cut\n  - [ ] sand');
  });
});

describe('BulletToTask', () => {
  it.each([
    ['- [ ] Buy oil', '- [ ] Buy oil'],
    ['* [ ] Buy oil', '- [ ] Buy oil'],
    ['- [x] Done', '- [x] Done'],
    ['- [X] Done', '- [x] Done'],
    ['- [] Empty brackets', '- [ ] Empty brackets'],
    // Without the bullet, TaskItem's own rule already worked; still does.
    ['[ ] Buy oil', '- [ ] Buy oil'],
  ])('typing %j makes a checkbox', (input, saved) => {
    const e = open();
    type(e, input);
    expect(md(e)).toBe(saved);
    expect(md(e)).not.toContain('\\[');
  });

  it('sets the checked state', () => {
    const e = open();
    type(e, '- [x] Done');
    expect(e.getJSON().content?.[0]).toMatchObject({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true } }] });
  });

  it('Enter after a task starts another task', () => {
    const e = open();
    type(e, '- [ ] One');
    e.commands.enter();
    type(e, 'Two');
    expect(md(e)).toBe('- [ ] One\n- [ ] Two');
  });

  it('turns one item of a longer bullet list into a task, keeping the bullets around it', () => {
    const e = open('- first\n- second');
    // Cursor at the start of "second".
    let pos = 0;
    e.state.doc.descendants((n, p) => {
      if (n.isText && n.text === 'second') pos = p;
    });
    e.commands.setTextSelection(pos);
    type(e, '[ ] ');
    const out = md(e);
    expect(out).toContain('- first');
    expect(out).toContain('- [ ] second');
    expect(out).not.toContain('\\[');
  });

  it('leaves brackets typed after other text alone', () => {
    const e = open();
    type(e, '- see [ ] here');
    expect(md(e)).toBe('- see \\[ \\] here');
  });

  it('leaves numbered lists alone', () => {
    const e = open();
    type(e, '1. [ ] Step');
    expect(e.getJSON().content?.[0]?.type).toBe('orderedList');
  });

  it('matches only bracket markers at the start', () => {
    expect(BULLET_TASK_INPUT.test('[ ] ')).toBe(true);
    expect(BULLET_TASK_INPUT.test('[x] ')).toBe(true);
    expect(BULLET_TASK_INPUT.test('[] ')).toBe(true);
    expect(BULLET_TASK_INPUT.test('[y] ')).toBe(false);
    expect(BULLET_TASK_INPUT.test('a [ ] ')).toBe(false);
  });
});
