import { beforeEach, describe, expect, it, vi } from 'vitest';

const { callPluginEndpoint, showToast, openTab } = vi.hoisted(() => ({
  callPluginEndpoint: vi.fn(),
  showToast: vi.fn(),
  openTab: vi.fn(),
}));
vi.mock('@api/client', () => ({ callPluginEndpoint }));
vi.mock('@stores/toast.svelte', () => ({ showToast }));
vi.mock('@stores/tabs.svelte', () => ({ openTab }));
vi.mock('@stores/fileTree.svelte', () => ({ getCurrentRootPath: () => '/ws' }));

import { isSafeNotePath, parsePluginReply, runPluginCommand, MAX_MESSAGE_CHARS } from './pluginCommands';

describe('isSafeNotePath', () => {
  it('accepts workspace-relative paths only', () => {
    expect(isSafeNotePath('Projects/Lamp/Notes.md')).toBe(true);
    for (const bad of ['', '/etc/passwd', '../x.md', 'a/../../x.md', 'a//b.md', 'a\\b.md', 'https://x', 'javascript:alert(1)']) {
      expect(isSafeNotePath(bad), bad).toBe(false);
    }
  });
});

describe('parsePluginReply', () => {
  it('reads insert, message and a safe open path', () => {
    expect(parsePluginReply('{"insert":"**hi**","message":"done","open":"Inbox/a.md","x":1}')).toEqual({
      insert: '**hi**',
      message: 'done',
      open: 'Inbox/a.md',
    });
  });

  it('drops an unsafe open path and non-string fields', () => {
    expect(parsePluginReply('{"open":"../../x","insert":5}')).toEqual({});
  });

  it('shows plain text and non-object JSON as the message, clipped', () => {
    expect(parsePluginReply('synced 3 prints')).toEqual({ message: 'synced 3 prints' });
    expect(parsePluginReply('[1,2]')).toEqual({ message: '[1,2]' });
    expect(parsePluginReply('x'.repeat(2000)).message).toHaveLength(MAX_MESSAGE_CHARS);
    expect(parsePluginReply('   ')).toEqual({});
  });
});

function fakeEditor(selected = 'picked') {
  const calls: string[] = [];
  const chain: Record<string, unknown> = {};
  for (const name of ['focus', 'deleteRange', 'setTextSelection', 'insertContent']) {
    chain[name] = (arg?: unknown) => {
      calls.push(arg === undefined ? name : `${name}(${JSON.stringify(arg)})`);
      return chain;
    };
  }
  chain.run = () => true;
  const editor = {
    isDestroyed: false,
    chain: () => chain,
    state: {
      selection: { from: 3, to: 9 },
      doc: { textBetween: () => selected },
    },
  };
  return { editor, calls };
}

describe('runPluginCommand', () => {
  beforeEach(() => {
    callPluginEndpoint.mockReset();
    showToast.mockReset();
    openTab.mockReset();
  });

  it('sends the note and selection, then inserts after the selection', async () => {
    callPluginEndpoint.mockResolvedValue('{"insert":"- [ ] task","message":"Added","open":"Inbox/t.md"}');
    const { editor, calls } = fakeEditor();
    const range = { from: 1, to: 3 };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await runPluginCommand('p', { id: 'add', endpoint: 'cmd', label: 'Add' }, 'slash', { editor: editor as any, range, notePath: 'a.md' });
    expect(callPluginEndpoint).toHaveBeenCalledWith('p', 'cmd', {
      kind: 'slash', command: 'add', note_path: 'a.md', selection: 'picked',
    }, '/ws');
    expect(calls).toContain(`deleteRange(${JSON.stringify(range)})`);
    expect(calls).toContain('setTextSelection(9)');
    expect(calls).toContain('insertContent("- [ ] task")');
    expect(showToast).toHaveBeenCalledWith('Added');
    expect(openTab).toHaveBeenCalledWith('Inbox/t.md', { preview: true });
  });

  it('says so when there is text to insert but no note open, and reports errors', async () => {
    callPluginEndpoint.mockResolvedValueOnce('{"insert":"x"}');
    await runPluginCommand('p', { id: 'a', endpoint: 'cmd', label: 'Stamp' }, 'command', { editor: null });
    expect(showToast).toHaveBeenCalledWith('Stamp: open a note to insert its text');

    callPluginEndpoint.mockRejectedValueOnce(new Error('Plugin is not enabled in this workspace'));
    await runPluginCommand('p', { id: 'a', endpoint: 'cmd', label: 'Stamp' }, 'command', {});
    expect(showToast).toHaveBeenLastCalledWith('Stamp: Plugin is not enabled in this workspace');
  });
});
