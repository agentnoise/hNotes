import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./database.svelte', () => ({ getCurrentDatabasePath: vi.fn(() => null), loadDatabase: vi.fn() }));
vi.mock('./gitHistoryModal.svelte', () => ({ notifyRestored: vi.fn() }));
vi.mock('./noteEditor.svelte', () => ({ getEditingPath: vi.fn(() => 'Plans.md'), hasUnsavedChanges: vi.fn(() => false) }));
vi.mock('./pdfViewer.svelte', () => ({ getAnnotatedPdf: vi.fn(() => 'manual.pdf'), reloadAnnotations: vi.fn() }));
vi.mock('./toast.svelte', () => ({ showToast: vi.fn() }));

import { getCurrentDatabasePath, loadDatabase } from './database.svelte';
import { notifyRestored } from './gitHistoryModal.svelte';
import { hasUnsavedChanges } from './noteEditor.svelte';
import { reloadAnnotations } from './pdfViewer.svelte';
import { showToast } from './toast.svelte';
import { applyLinkUpdates, linkMessage } from './linkUpdates.svelte';

beforeEach(() => vi.clearAllMocks());

describe('applyLinkUpdates', () => {
  it('does nothing when no links changed', () => {
    applyLinkUpdates({ links_updated: [], links_broken: [] });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('reloads the open note only when its links changed', () => {
    applyLinkUpdates({ links_updated: ['Other.md'], links_broken: [] });
    expect(notifyRestored).not.toHaveBeenCalled();
    applyLinkUpdates({ links_updated: ['Other.md', 'Plans.md'], links_broken: [] });
    expect(notifyRestored).toHaveBeenCalledWith('Plans.md');
    expect(showToast).toHaveBeenLastCalledWith('Links updated in 2 files', undefined, undefined);
  });

  it('keeps edits typed meanwhile', () => {
    vi.mocked(hasUnsavedChanges).mockReturnValueOnce(true);
    applyLinkUpdates({ links_updated: ['Plans.md'], links_broken: [] });
    expect(notifyRestored).not.toHaveBeenCalled();
  });

  it('reloads the comments of the open PDF', () => {
    applyLinkUpdates({ links_updated: ['Plans.md'], links_broken: [] });
    expect(reloadAnnotations).not.toHaveBeenCalled();
    applyLinkUpdates({ links_updated: ['manual.pdf'], links_broken: [] });
    expect(reloadAnnotations).toHaveBeenCalled();
  });

  it('reloads the open database', () => {
    vi.mocked(getCurrentDatabasePath).mockReturnValue('Jobs.hnotesdb');
    applyLinkUpdates({ links_updated: ['Jobs.hnotesdb'], links_broken: [] });
    expect(loadDatabase).toHaveBeenCalledWith('Jobs.hnotesdb');
  });
});

describe('linkMessage', () => {
  const report = (links_updated: string[], links_broken: string[]) => ({ links_updated, links_broken });

  it('says nothing when no links are involved', () => {
    expect(linkMessage(report([], []), 'Shop/Lamp.md')).toBeNull();
    expect(linkMessage(report([], []))).toBeNull();
  });

  it('warns about a name links cannot use', () => {
    expect(linkMessage(report([], []), 'Shop/C# lamp.md')?.text).toContain("can't link to this name");
    expect(linkMessage(report([], []), 'C#/Lamp.md')).toBeNull();
    const m = linkMessage(report(['Jobs.hnotesdb'], ['Plans.md']), 'C# lamp.md');
    expect(m?.warning).toBe(true);
    expect(m?.text).toMatch(/^Links updated in 1 file\. Links in 1 file stopped working: .*#, \| or \]/);
  });

  it('reports links that could not be updated for another reason', () => {
    expect(linkMessage(report([], ['a.md', 'b.md']), 'Lamp.md')?.text).toBe("Links in 2 files couldn't be updated");
  });
});
