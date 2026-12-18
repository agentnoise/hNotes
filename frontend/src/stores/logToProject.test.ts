import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import type { Editor } from '@tiptap/core';
import { createHnotesEditor } from '@utils/editorConfig';

vi.mock('@api/projectLog', () => ({ logToProject: vi.fn() }));
vi.mock('./toast.svelte', () => ({ showToast: vi.fn() }));
vi.mock('./fileTree.svelte', () => ({ refreshTree: vi.fn() }));

import { logToProject } from '@api/projectLog';
import {
  textToLog,
  setLogEditor,
  openLogToProject,
  getLogDraft,
  isLogToProjectOpen,
  submitLogToProject,
  resetStore,
} from './logToProject.svelte';
import { getMarkdownFromEditor } from '@utils/editorConfig';

let editor: Editor;

function make(md: string): Editor {
  editor = createHnotesEditor(md, () => {}) as Editor;
  return editor;
}

/** Position just inside the first text node containing `needle`. */
function posOf(ed: Editor, needle: string): number {
  let at = -1;
  ed.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(needle)) at = pos + node.text.indexOf(needle);
  });
  return at;
}

beforeEach(() => resetStore());
afterEach(() => editor?.destroy());

describe('textToLog', () => {
  it('takes the cursor’s paragraph as markdown', () => {
    const ed = make('Shop day.\n\nGlued the **lamp** base.\n\nRead 40 pages.');
    ed.commands.setTextSelection(posOf(ed, 'base'));
    const r = textToLog(ed);
    expect(r.text.trim()).toBe('Glued the **lamp** base.');
    expect(ed.state.doc.resolve(r.insertAt).parent.textContent).toBe('Glued the lamp base.');
  });

  it('takes a selection as markdown', () => {
    const ed = make('One.\n\nTwo *b*.\n\nThree.');
    ed.commands.setTextSelection({ from: posOf(ed, 'One'), to: posOf(ed, 'b') + 2 });
    expect(textToLog(ed).text.trim()).toBe('One.\n\nTwo *b*.');
  });

  it('keeps formatting in part of one paragraph', () => {
    const ed = make('Glued the **lamp** base today.');
    ed.commands.setTextSelection({ from: posOf(ed, 'the'), to: posOf(ed, ' today') });
    const r = textToLog(ed);
    expect(r.text.trim()).toBe('the **lamp** base');
    expect(r.insertAt).toBe(posOf(ed, ' today'));
  });
});

describe('log to project', () => {
  it('logs, then links the entry after the paragraph', async () => {
    const ed = make('Shop day.\n\nGlued the base.');
    setLogEditor(ed, 'Journal/2026/12/2026-12-02.md');
    ed.commands.setTextSelection(posOf(ed, 'base'));
    openLogToProject();
    expect(isLogToProjectOpen()).toBe(true);
    expect(getLogDraft()).toEqual({ text: 'Glued the base.', date: '2026-12-02', path: 'Journal/2026/12/2026-12-02.md' });

    vi.mocked(logToProject).mockResolvedValue({
      log_path: 'Projects/Lamp/Log.md',
      date: '2026-12-02',
      link: 'Projects/Lamp/Log#2026-12-02',
      project_name: 'Lamp',
      created: false,
    });
    expect(await submitLogToProject('Projects/Lamp', 'Glued the base.', '2026-12-02')).toBeNull();
    expect(vi.mocked(logToProject).mock.calls[0][0]).toEqual({
      project: 'Projects/Lamp',
      text: 'Glued the base.',
      date: '2026-12-02',
      source: 'Journal/2026/12/2026-12-02.md',
    });
    expect(isLogToProjectOpen()).toBe(false);
    expect(getMarkdownFromEditor(ed)).toBe('Shop day.\n\nGlued the base. → [[Projects/Lamp/Log#2026-12-02|Lamp]]');
  });

  it('keeps the dialog open with the server’s message on failure', async () => {
    const ed = make('Glued.');
    setLogEditor(ed, 'n.md');
    ed.commands.setTextSelection(1);
    openLogToProject();
    vi.mocked(logToProject).mockRejectedValue(new Error('No project folder "X"'));
    expect(await submitLogToProject('X', 'Glued.', '2026-12-02')).toBe('No project folder "X"');
    expect(isLogToProjectOpen()).toBe(true);
    expect(getMarkdownFromEditor(ed)).toBe('Glued.');
  });
});
