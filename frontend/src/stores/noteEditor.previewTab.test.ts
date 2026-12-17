// A note opened as a preview tab is kept as soon as it is really edited, so
// the next browsing click can't replace a tab with unsaved work.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@api/client')>()),
  updateNote: vi.fn(async () => ({ path: 'a.md', modified: 2 })),
}));
vi.mock('@api/workspace', () => ({ updateWorkspace: vi.fn() }));

import { startEditing, setEditorContent, resetStore } from './noteEditor.svelte';
import { openTab, getPreviewTab, resetStore as resetTabs } from './tabs.svelte';

describe('noteEditor and the preview tab', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetStore();
    resetTabs();
  });

  it('opening without editing leaves the tab a preview', () => {
    openTab('a.md', { preview: true });
    startEditing('a.md', 'Hello', 1);
    // The editor echoes the same content back on load: not an edit.
    setEditorContent('Hello', true);
    expect(getPreviewTab()).toBe('a.md');
  });

  it('the first real edit keeps the tab', () => {
    openTab('a.md', { preview: true });
    startEditing('a.md', 'Hello', 1);
    setEditorContent('Hello there', true);
    expect(getPreviewTab()).toBeNull();
  });
});
