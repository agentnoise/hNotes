/**
 * Integration check: the JSON produced by buildDirectoryContent inserts into a
 * real hnotes TipTap editor and round-trips to markdown as a nested bullet list
 * of [[wikilinks]].
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { FileNode } from '@app-types/index';
import { createHnotesEditor, getMarkdownFromEditor } from './editorConfig';
import { resolveDirectoryContext, buildDirectoryContent } from './directoryTree';

const file = (path: string, extra: Partial<FileNode> = {}): FileNode => ({
  name: path.split('/').pop() ?? path, path, is_dir: false, children: null, ...extra,
});
const dir = (path: string, children: FileNode[]): FileNode => ({
  name: path.split('/').pop() ?? path, path, is_dir: true, children,
});

const TREE: FileNode[] = [
  dir('Projects', [
    dir('Projects/Active', [file('Projects/Active/CNC Tray.md')]),
    file('Projects/README.md'),
  ]),
];

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

describe('directory tree editor round-trip', () => {
  it('inserts as a nested bullet list and serializes to [[wikilinks]]', () => {
    editor = createHnotesEditor('');
    const ctx = resolveDirectoryContext('Projects/.Projects.md', TREE)!;
    const built = buildDirectoryContent(ctx.children);
    editor.chain().focus().insertContent(built.content!).run();

    const md = getMarkdownFromEditor(editor);
    // leaf notes are wikilinks (extension stripped)
    expect(md).toContain('[[README]]');
    expect(md).toContain('[[CNC Tray]]');
    // folders are bold labels
    expect(md).toContain('**Active**');
    // nested structure: the CNC Tray link is indented under Active
    expect(md).toMatch(/\*\*Active\*\*[\s\S]*\[\[CNC Tray\]\]/);
    // and it's a bullet list
    expect(md).toMatch(/^[-*] /m);
  });
});
