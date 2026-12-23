import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./database.svelte', () => ({ getCurrentDatabasePath: vi.fn(() => null), loadDatabase: vi.fn() }));
vi.mock('./gitHistoryModal.svelte', () => ({ notifyRestored: vi.fn() }));
vi.mock('./noteEditor.svelte', () => ({ getEditingPath: vi.fn(() => 'Plans.md'), hasUnsavedChanges: vi.fn(() => false) }));
vi.mock('./toast.svelte', () => ({ showToast: vi.fn() }));

import { getCurrentDatabasePath, loadDatabase } from './database.svelte';
import { notifyRestored } from './gitHistoryModal.svelte';
import { hasUnsavedChanges } from './noteEditor.svelte';
import { showToast } from './toast.svelte';
import { applyLinkUpdates } from './linkUpdates.svelte';

beforeEach(() => vi.clearAllMocks());

describe('applyLinkUpdates', () => {
  it('does nothing when no links changed', () => {
    applyLinkUpdates([]);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('reloads the open note only when its links changed', () => {
    applyLinkUpdates(['Other.md']);
    expect(notifyRestored).not.toHaveBeenCalled();
    applyLinkUpdates(['Other.md', 'Plans.md']);
    expect(notifyRestored).toHaveBeenCalledWith('Plans.md');
    expect(showToast).toHaveBeenLastCalledWith('Links updated in 2 files');
  });

  it('keeps edits typed meanwhile', () => {
    vi.mocked(hasUnsavedChanges).mockReturnValueOnce(true);
    applyLinkUpdates(['Plans.md']);
    expect(notifyRestored).not.toHaveBeenCalled();
  });

  it('reloads the open database', () => {
    vi.mocked(getCurrentDatabasePath).mockReturnValue('Jobs.hnotesdb');
    applyLinkUpdates(['Jobs.hnotesdb']);
    expect(loadDatabase).toHaveBeenCalledWith('Jobs.hnotesdb');
  });
});
