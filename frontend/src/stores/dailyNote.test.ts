/**
 * Daily Note store tests.
 *
 * Covers the four acceptance-criteria paths:
 *  - config defaults when settings absent
 *  - open-existing (pathExists → openTab, no createNote)
 *  - create-without-template (createNote + openTab)
 *  - create-with-template (instantiateTemplate + openTab)
 *  - folder auto-create (missing segments → createNote is_folder)
 *  - no-workspace guard returns null
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetActiveWorkspace,
  mockGetCurrentRootPath,
  mockPathExists,
  mockExpandPath,
  mockRefreshTree,
  mockOpenTab,
  mockRefreshTags,
  mockInstantiateTemplate,
  mockShowToast,
  mockCreateNote,
  mockSyncActiveWorkspaceSettings,
  mockUpdateWorkspace,
  mockFormatDailyNoteName,
} = vi.hoisted(() => ({
  mockGetActiveWorkspace: vi.fn(),
  mockGetCurrentRootPath: vi.fn(),
  mockPathExists: vi.fn(),
  mockExpandPath: vi.fn(),
  mockRefreshTree: vi.fn(),
  mockOpenTab: vi.fn(),
  mockRefreshTags: vi.fn(),
  mockInstantiateTemplate: vi.fn(),
  mockShowToast: vi.fn(),
  mockCreateNote: vi.fn(),
  mockSyncActiveWorkspaceSettings: vi.fn(),
  mockUpdateWorkspace: vi.fn(),
  mockFormatDailyNoteName: vi.fn(),
}));

vi.mock('@api/client', async (importOriginal) => ({
  ApiRequestError: (await importOriginal<typeof import('@api/client')>()).ApiRequestError,
  createNote: mockCreateNote,
}));

vi.mock('@api/workspace', () => ({
  updateWorkspace: mockUpdateWorkspace,
}));

vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: mockGetActiveWorkspace,
  syncActiveWorkspaceSettings: mockSyncActiveWorkspaceSettings,
}));

vi.mock('@stores/fileTree.svelte', () => ({
  getCurrentRootPath: mockGetCurrentRootPath,
  pathExists: mockPathExists,
  expandPath: mockExpandPath,
  refreshTree: mockRefreshTree,
}));

vi.mock('@stores/tabs.svelte', () => ({
  openTab: mockOpenTab,
}));

vi.mock('@stores/tags.svelte', () => ({
  refreshTags: mockRefreshTags,
}));

vi.mock('@stores/templates.svelte', () => ({
  instantiateTemplate: mockInstantiateTemplate,
}));

vi.mock('@stores/toast.svelte', () => ({
  showToast: mockShowToast,
}));

vi.mock('@utils/format', () => ({
  formatDailyNoteName: mockFormatDailyNoteName,
}));

import { ApiRequestError } from '@api/client';
import {
  getDailyNoteConfig,
  getDailyNotePath,
  ensureDailyNote,
  hasDailyNoteTemplate,
  openOrCreateDailyNote,
  saveDailyNoteSetting,
  getError,
  resetDailyNoteStore,
  DAILY_NOTE_FOLDER_KEY,
  DAILY_NOTE_FORMAT_KEY,
  DAILY_NOTE_TEMPLATE_KEY,
} from './dailyNote.svelte';

const WORKSPACE = {
  id: 'ws-1',
  name: 'Personal',
  root_path: '/home/user/Notes',
  settings: {},
  created_at: 1000,
};

function activeWorkspace(ws: unknown): void {
  mockGetActiveWorkspace.mockReturnValue(ws);
}

beforeEach(() => {
  resetDailyNoteStore();
  vi.clearAllMocks();
  mockGetCurrentRootPath.mockReturnValue('/home/user/Notes');
  mockRefreshTree.mockResolvedValue(undefined);
  mockRefreshTags.mockResolvedValue(undefined);
  mockCreateNote.mockResolvedValue(undefined);
  mockInstantiateTemplate.mockResolvedValue(null);
  mockUpdateWorkspace.mockResolvedValue({});
  mockShowToast.mockImplementation(() => {});
  mockSyncActiveWorkspaceSettings.mockImplementation(() => {});
  mockExpandPath.mockImplementation(() => {});
  mockOpenTab.mockImplementation(() => {});
  mockPathExists.mockReturnValue(false);
  // Deterministic date: every test gets "2026-06-18" or the configured
  // format's equivalent. Tests that use a non-default format set their
  // own mock return value inside the test body.
  mockFormatDailyNoteName.mockImplementation(
    (format: string) => format.replaceAll('YYYY', '2026').replaceAll('MM', '06').replaceAll('DD', '18'),
  );
});

describe('getDailyNoteConfig', () => {
  it('returns defaults when no workspace is active', () => {
    activeWorkspace(null);
    const cfg = getDailyNoteConfig();
    expect(cfg).toEqual({ folder: 'Daily', format: 'YYYY-MM-DD', template: 'none' });
  });

  it('returns defaults when workspace has no daily_note_* settings', () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    expect(getDailyNoteConfig()).toEqual({
      folder: 'Daily',
      format: 'YYYY-MM-DD',
      template: 'none',
    });
  });

  it('returns the configured values when keys are present', () => {
    activeWorkspace({
      ...WORKSPACE,
      settings: {
        [DAILY_NOTE_FOLDER_KEY]: 'Journal/2026',
        [DAILY_NOTE_FORMAT_KEY]: 'YYYY/MM/DD',
        [DAILY_NOTE_TEMPLATE_KEY]: 'templates/daily.md',
      },
    });
    expect(getDailyNoteConfig()).toEqual({
      folder: 'Journal/2026',
      format: 'YYYY/MM/DD',
      template: 'templates/daily.md',
    });
  });
});

describe('openOrCreateDailyNote — open existing', () => {
  it('calls openTab and does NOT call createNote when the note already exists', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockPathExists.mockReturnValue(true); // the note exists

    const result = await openOrCreateDailyNote();

    expect(result).toBe('Daily/2026-06-18.md');
    expect(mockOpenTab).toHaveBeenCalledWith('Daily/2026-06-18.md');
    expect(mockCreateNote).not.toHaveBeenCalled();
    expect(mockInstantiateTemplate).not.toHaveBeenCalled();
  });

  it('uses the configured folder and format for the existing-note path', async () => {
    activeWorkspace({
      ...WORKSPACE,
      settings: {
        [DAILY_NOTE_FOLDER_KEY]: 'Journal',
        [DAILY_NOTE_FORMAT_KEY]: 'YYYY_MM_DD',
      },
    });
    mockPathExists.mockImplementation((p: string) => p === 'Journal/2026_06_18.md');

    const result = await openOrCreateDailyNote();
    expect(result).toBe('Journal/2026_06_18.md');
    expect(mockOpenTab).toHaveBeenCalledWith('Journal/2026_06_18.md');
  });
});

describe('openOrCreateDailyNote — create without template', () => {
  it('calls createNote with empty content then openTab', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockPathExists.mockReturnValue(false);

    const result = await openOrCreateDailyNote();

    expect(result).toBe('Daily/2026-06-18.md');
    // Folder segment "Daily" was missing → created as a folder
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily', is_folder: true },
      '/home/user/Notes',
    );
    // Then the note itself
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily/2026-06-18.md', content: '' },
      '/home/user/Notes',
    );
    expect(mockExpandPath).toHaveBeenCalledWith('Daily');
    expect(mockOpenTab).toHaveBeenCalledWith('Daily/2026-06-18.md');
    expect(mockRefreshTags).toHaveBeenCalled();
    expect(mockInstantiateTemplate).not.toHaveBeenCalled();
  });

  it('creates nested folder segments when format contains slashes', async () => {
    activeWorkspace({
      ...WORKSPACE,
      settings: {
        [DAILY_NOTE_FORMAT_KEY]: 'YYYY/MM/DD',
        [DAILY_NOTE_FOLDER_KEY]: 'Daily',
      },
    });
    mockPathExists.mockReturnValue(false);

    const result = await openOrCreateDailyNote();

    expect(result).toBe('Daily/2026/06/18.md');
    // The full dir is "Daily/2026/06" — all three segments created as folders
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily', is_folder: true },
      '/home/user/Notes',
    );
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily/2026', is_folder: true },
      '/home/user/Notes',
    );
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily/2026/06', is_folder: true },
      '/home/user/Notes',
    );
    // Then the note at the full nested path
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily/2026/06/18.md', content: '' },
      '/home/user/Notes',
    );
    expect(mockOpenTab).toHaveBeenCalledWith('Daily/2026/06/18.md');
  });

  it('does not create folder segments that already exist', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    // "Daily" folder already exists, but the note doesn't
    mockPathExists.mockImplementation((p: string) => p === 'Daily');

    const result = await openOrCreateDailyNote();
    expect(result).toBe('Daily/2026-06-18.md');
    // Only the note creation call — no is_folder call for "Daily"
    expect(mockCreateNote).toHaveBeenCalledTimes(1);
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily/2026-06-18.md', content: '' },
      '/home/user/Notes',
    );
  });
});

describe('openOrCreateDailyNote — already on disk but missing from the tree', () => {
  const conflict = () => new ApiRequestError(409, { error: 'Folder already exists' });

  it('uses an existing folder', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockPathExists.mockReturnValue(false);
    mockCreateNote.mockImplementation(async (d: { is_folder?: boolean }) => {
      if (d.is_folder) throw conflict();
    });
    expect(await openOrCreateDailyNote()).toBe('Daily/2026-06-18.md');
    expect(mockCreateNote).toHaveBeenLastCalledWith(
      { path: 'Daily/2026-06-18.md', content: '' },
      '/home/user/Notes',
    );
    expect(mockOpenTab).toHaveBeenCalledWith('Daily/2026-06-18.md');
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it("opens today's note when it already exists", async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockPathExists.mockReturnValue(false);
    mockCreateNote.mockRejectedValue(conflict());
    expect(await openOrCreateDailyNote()).toBe('Daily/2026-06-18.md');
    expect(mockOpenTab).toHaveBeenCalledWith('Daily/2026-06-18.md');
  });
});

describe('getDailyNotePath / ensureDailyNote (Today page)', () => {
  it('computes the path from the configured folder and format without creating anything', () => {
    activeWorkspace({ ...WORKSPACE, settings: { [DAILY_NOTE_FOLDER_KEY]: '/Journal/' } });
    expect(getDailyNotePath()).toBe('Journal/2026-06-18.md');
    expect(mockCreateNote).not.toHaveBeenCalled();
  });

  it('reports whether a template is configured', () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    expect(hasDailyNoteTemplate()).toBe(false);
    activeWorkspace({ ...WORKSPACE, settings: { [DAILY_NOTE_TEMPLATE_KEY]: 'Daily.md' } });
    expect(hasDailyNoteTemplate()).toBe(true);
  });

  it('creates the note with the given body but does not open it', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockPathExists.mockReturnValue(false);
    const result = await ensureDailyNote('First line.');
    expect(result).toBe('Daily/2026-06-18.md');
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily/2026-06-18.md', content: 'First line.' },
      '/home/user/Notes',
    );
    expect(mockOpenTab).not.toHaveBeenCalled();
  });

  it('returns an existing note untouched', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockPathExists.mockReturnValue(true);
    expect(await ensureDailyNote('ignored')).toBe('Daily/2026-06-18.md');
    expect(mockCreateNote).not.toHaveBeenCalled();
  });
});

describe('openOrCreateDailyNote — create with template', () => {
  it('calls instantiateTemplate then openTab with result.path', async () => {
    activeWorkspace({
      ...WORKSPACE,
      settings: { [DAILY_NOTE_TEMPLATE_KEY]: 'templates/daily.md' },
    });
    mockPathExists.mockReturnValue(false);
    mockInstantiateTemplate.mockResolvedValue({ path: 'Daily/2026-06-18.md' });

    const result = await openOrCreateDailyNote();

    expect(result).toBe('Daily/2026-06-18.md');
    expect(mockInstantiateTemplate).toHaveBeenCalledWith(
      'templates/daily.md',
      '2026-06-18',
      'Daily',
    );
    expect(mockOpenTab).toHaveBeenCalledWith('Daily/2026-06-18.md');
    // No blank createNote call — template path handles content
    expect(mockCreateNote).not.toHaveBeenCalledWith(
      expect.objectContaining({ content: '' }),
      expect.anything(),
    );
    // But the folder-ensure still ran (createNote is_folder for "Daily")
    expect(mockCreateNote).toHaveBeenCalledWith(
      { path: 'Daily', is_folder: true },
      '/home/user/Notes',
    );
  });

  it('passes undefined parentPath when folder is empty', async () => {
    activeWorkspace({
      ...WORKSPACE,
      settings: {
        [DAILY_NOTE_FOLDER_KEY]: '',
        [DAILY_NOTE_TEMPLATE_KEY]: 'templates/daily.md',
      },
    });
    mockInstantiateTemplate.mockResolvedValue({ path: '2026-06-18.md' });

    await openOrCreateDailyNote();
    expect(mockInstantiateTemplate).toHaveBeenCalledWith(
      'templates/daily.md',
      '2026-06-18',
      undefined,
    );
  });
});

describe('openOrCreateDailyNote — no-workspace guard', () => {
  it('returns null without calling any API when no workspace is active', async () => {
    activeWorkspace(null);
    const result = await openOrCreateDailyNote();
    expect(result).toBeNull();
    expect(mockCreateNote).not.toHaveBeenCalled();
    expect(mockInstantiateTemplate).not.toHaveBeenCalled();
    expect(mockOpenTab).not.toHaveBeenCalled();
  });
});

describe('openOrCreateDailyNote — error handling', () => {
  it('shows a toast and returns null when createNote throws', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    mockCreateNote.mockRejectedValue(new Error('Disk full'));
    const result = await openOrCreateDailyNote();
    expect(result).toBeNull();
    expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('Disk full'));
    expect(getError()).toContain('Disk full');
  });
});

describe('saveDailyNoteSetting', () => {
  it('spreads existing settings, syncs in-memory, and fire-and-forgets API call', async () => {
    activeWorkspace({
      ...WORKSPACE,
      settings: { existing_key: 'keep_me' },
    });

    await saveDailyNoteSetting('format', 'YYYY/MM/DD');

    expect(mockSyncActiveWorkspaceSettings).toHaveBeenCalledWith({
      existing_key: 'keep_me',
      [DAILY_NOTE_FORMAT_KEY]: 'YYYY/MM/DD',
    });
    expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', {
      settings: {
        existing_key: 'keep_me',
        [DAILY_NOTE_FORMAT_KEY]: 'YYYY/MM/DD',
      },
    });
  });

  it('no-ops when no active workspace', async () => {
    activeWorkspace(null);
    await saveDailyNoteSetting('folder', 'Journal');
    expect(mockSyncActiveWorkspaceSettings).not.toHaveBeenCalled();
    expect(mockUpdateWorkspace).not.toHaveBeenCalled();
  });

  it('writes the folder key for "folder"', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    await saveDailyNoteSetting('folder', 'Notes/Daily');
    expect(mockSyncActiveWorkspaceSettings).toHaveBeenCalledWith({
      [DAILY_NOTE_FOLDER_KEY]: 'Notes/Daily',
    });
  });

  it('writes the template key for "template"', async () => {
    activeWorkspace({ ...WORKSPACE, settings: {} });
    await saveDailyNoteSetting('template', 'templates/daily.md');
    expect(mockSyncActiveWorkspaceSettings).toHaveBeenCalledWith({
      [DAILY_NOTE_TEMPLATE_KEY]: 'templates/daily.md',
    });
  });
});