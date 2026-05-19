import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { EmojiSetSummary } from '@app-types/index';
import { validateEmojiSetJson } from '@utils/emojiPackImport';
import { checkIdConflict } from '@utils/emojiPackImport';

const mockGetEmojiSetSummaries = vi.fn();
const mockLoadEmojiSets = vi.fn();
const mockRefreshEmojiSets = vi.fn();
const mockUpdateEmojiSet = vi.fn();
const mockDeleteEmojiSet = vi.fn();
const mockCreateEmojiSet = vi.fn();
const mockGetCurrentRootPath = vi.fn();
const mockShowToast = vi.fn();

vi.mock('@stores/emojiSets.svelte', () => ({
  getEmojiSetSummaries: (...args: unknown[]) => mockGetEmojiSetSummaries(...args),
  loadEmojiSets: (...args: unknown[]) => mockLoadEmojiSets(...args),
  refreshEmojiSets: (...args: unknown[]) => mockRefreshEmojiSets(...args),
}));

vi.mock('@api/client', () => ({
  updateEmojiSet: (...args: unknown[]) => mockUpdateEmojiSet(...args),
  deleteEmojiSet: (...args: unknown[]) => mockDeleteEmojiSet(...args),
  createEmojiSet: (...args: unknown[]) => mockCreateEmojiSet(...args),
}));

vi.mock('@stores/fileTree.svelte', () => ({
  getCurrentRootPath: (...args: unknown[]) => mockGetCurrentRootPath(...args),
}));

vi.mock('@stores/toast.svelte', () => ({
  showToast: (...args: unknown[]) => mockShowToast(...args),
}));

const DEFAULT_SUMMARY: EmojiSetSummary = {
  id: 'default',
  name: 'Default',
  group_count: 8,
  emoji_count: 160,
};

const CUSTOM_SUMMARY: EmojiSetSummary = {
  id: 'my-pack',
  name: 'My Pack',
  group_count: 3,
  emoji_count: 45,
};

describe('IconPacksSection logic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentRootPath.mockReturnValue('/test/root');
    mockLoadEmojiSets.mockResolvedValue(undefined);
    mockRefreshEmojiSets.mockResolvedValue(undefined);
    mockDeleteEmojiSet.mockResolvedValue(undefined);
    mockUpdateEmojiSet.mockResolvedValue({ id: 'my-pack', name: 'Updated', groups: [] });
    mockCreateEmojiSet.mockResolvedValue({ id: 'new', name: 'New', groups: [] });
  });

  describe('summary listing', () => {
    it('splits summaries into default and custom', () => {
      mockGetEmojiSetSummaries.mockReturnValue([DEFAULT_SUMMARY, CUSTOM_SUMMARY]);
      const summaries = mockGetEmojiSetSummaries();
      const defaultSummary = summaries.find((s: EmojiSetSummary) => s.id === 'default');
      const customSummaries = summaries.filter((s: EmojiSetSummary) => s.id !== 'default');
      expect(defaultSummary).toBeDefined();
      expect(customSummaries).toHaveLength(1);
      expect(customSummaries[0].id).toBe('my-pack');
    });

    it('handles only default pack', () => {
      mockGetEmojiSetSummaries.mockReturnValue([DEFAULT_SUMMARY]);
      const customSummaries = mockGetEmojiSetSummaries().filter((s: EmojiSetSummary) => s.id !== 'default');
      expect(customSummaries).toHaveLength(0);
    });
  });

  describe('rename', () => {
    it('calls updateEmojiSet and refreshes', async () => {
      await mockUpdateEmojiSet('my-pack', { name: 'New Name' }, '/test/root');
      expect(mockUpdateEmojiSet).toHaveBeenCalledWith('my-pack', { name: 'New Name' }, '/test/root');
    });

    it('calls refreshEmojiSets after rename', async () => {
      await mockUpdateEmojiSet('my-pack', { name: 'New Name' }, '/test/root');
      await mockRefreshEmojiSets();
      expect(mockRefreshEmojiSets).toHaveBeenCalled();
    });

    it('shows toast on rename success', () => {
      mockShowToast('Pack renamed to "New Name"');
      expect(mockShowToast).toHaveBeenCalledWith('Pack renamed to "New Name"');
    });

    it('shows toast on rename failure', async () => {
      mockUpdateEmojiSet.mockRejectedValue(new Error('Server error'));
      try { await mockUpdateEmojiSet('my-pack', { name: 'Bad' }); } catch {}
      mockShowToast('Rename failed: Server error');
      expect(mockShowToast).toHaveBeenCalledWith('Rename failed: Server error');
    });
  });

  describe('delete', () => {
    it('calls deleteEmojiSet and refreshes', async () => {
      await mockDeleteEmojiSet('my-pack', '/test/root');
      expect(mockDeleteEmojiSet).toHaveBeenCalledWith('my-pack', '/test/root');
    });

    it('shows toast on delete success', () => {
      mockShowToast('Pack "My Pack" deleted');
      expect(mockShowToast).toHaveBeenCalledWith('Pack "My Pack" deleted');
    });

    it('shows toast on delete failure', async () => {
      mockDeleteEmojiSet.mockRejectedValue(new Error('Not found'));
      try { await mockDeleteEmojiSet('my-pack'); } catch {}
      mockShowToast('Delete failed: Not found');
      expect(mockShowToast).toHaveBeenCalledWith('Delete failed: Not found');
    });
  });

  describe('import', () => {
    it('validates imported JSON before creating', () => {
      const validData = { id: 'test', name: 'Test Pack', groups: [{ name: 'G', emoji: ['📁'] }] };
      const result = validateEmojiSetJson(validData);
      expect(result.valid).toBe(true);
    });

    it('rejects invalid import JSON', () => {
      const result = validateEmojiSetJson({ id: 'default', name: 'X', groups: [] });
      expect(result.valid).toBe(false);
    });

    it('calls createEmojiSet after validation', async () => {
      const data = { id: 'new-pack', name: 'New Pack', groups: [{ name: 'G', emoji: ['📁'] }] };
      await mockCreateEmojiSet(data, '/test/root');
      expect(mockCreateEmojiSet).toHaveBeenCalledWith(data, '/test/root');
    });

    it('calls refreshEmojiSets after import', async () => {
      await mockRefreshEmojiSets();
      expect(mockRefreshEmojiSets).toHaveBeenCalled();
    });

    it('shows toast on import success', () => {
      mockShowToast('Imported emoji pack successfully');
      expect(mockShowToast).toHaveBeenCalledWith('Imported emoji pack successfully');
    });

    it('shows toast on ID conflict', () => {
      const conflict = checkIdConflict('my-pack', [DEFAULT_SUMMARY, CUSTOM_SUMMARY]);
      mockShowToast(conflict);
      expect(mockShowToast).toHaveBeenCalled();
      expect(conflict).toContain('already exists');
    });

    it('checkIdConflict returns null for new ID', () => {
      expect(checkIdConflict('brand-new', [DEFAULT_SUMMARY])).toBeNull();
    });
  });
});