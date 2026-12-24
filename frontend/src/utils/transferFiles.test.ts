import { beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';

vi.mock('@api/client', () => ({ exportWorkspace: vi.fn(async () => new Blob(['zip'])) }));
vi.mock('@stores/import.svelte', () => ({ startImport: vi.fn(async () => {}) }));
vi.mock('@stores/toast.svelte', () => ({ showToast: vi.fn() }));
vi.mock('@stores/workspaceStore.svelte', () => ({ getActiveWorkspace: () => ({ root_path: '/ws' }) }));
vi.mock('./filePicker', async (original) => ({
  ...(await original<typeof import('./filePicker')>()),
  openFilePicker: vi.fn(async () => []),
  triggerBlobDownload: vi.fn(),
}));

import { exportWorkspace } from '@api/client';
import { startImport } from '@stores/import.svelte';
import { showToast } from '@stores/toast.svelte';
import { openFilePicker, triggerBlobDownload } from './filePicker';
import { exportZip, importFiles, importZip } from './transferFiles';

/** `Uint8Array.from`: fflate doesn't take what TextEncoder makes in jsdom. */
const bytes = (text: string) => Uint8Array.from(new TextEncoder().encode(text));
const zip = (entries: Record<string, string>): File => {
  const data = zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, bytes(v)])));
  return Object.assign(new File([], 'a.zip'), { arrayBuffer: async () => data.slice().buffer });
};

beforeEach(() => vi.clearAllMocks());

describe('importFiles', () => {
  it('offers notes and PDFs, and puts them in the folder', async () => {
    const files = [new File(['x'], 'a.pdf')];
    vi.mocked(openFilePicker).mockResolvedValueOnce(files);
    await importFiles('Learning/Reading');
    expect(vi.mocked(openFilePicker).mock.calls[0][0]?.accept).toContain('.pdf');
    expect(startImport).toHaveBeenCalledWith(files, 'Learning/Reading', '/ws', false);
  });

  it('uses the top level for no folder, and does nothing when cancelled', async () => {
    await importFiles('');
    expect(startImport).not.toHaveBeenCalled();
    vi.mocked(openFilePicker).mockResolvedValueOnce([new File(['x'], 'a.md')]);
    await importFiles('');
    expect(vi.mocked(startImport).mock.calls[0][1]).toBe('.');
  });
});

describe('importZip', () => {
  it('takes the notes out of a ZIP', async () => {
    vi.mocked(openFilePicker).mockResolvedValueOnce([zip({ 'notes/a.md': '# A', 'b.txt': 'no' })]);
    await importZip('Inbox');
    const [files, folder] = vi.mocked(startImport).mock.calls[0];
    expect([files.length, folder]).toEqual([1, 'Inbox']);
  });

  it('says so when there are none, or it is a SiYuan export for a folder', async () => {
    vi.mocked(openFilePicker).mockResolvedValueOnce([zip({ 'b.txt': 'no' })]);
    await importZip('Inbox');
    expect(showToast).toHaveBeenLastCalledWith('No markdown files found in ZIP archive');
    vi.mocked(openFilePicker).mockResolvedValueOnce([zip({ 'x.sy': '{}' })]);
    await importZip('Inbox');
    expect(vi.mocked(showToast).mock.lastCall?.[0]).toContain('top level');
    expect(startImport).not.toHaveBeenCalled();
  });
});

describe('exportZip', () => {
  it('names the download after the folder', async () => {
    await exportZip('Projects/Lamp');
    expect(exportWorkspace).toHaveBeenCalledWith('/ws', 'Projects/Lamp');
    expect(vi.mocked(triggerBlobDownload).mock.calls[0][1]).toBe('Lamp-export.zip');
    await exportZip('');
    expect(exportWorkspace).toHaveBeenLastCalledWith('/ws', undefined);
    expect(vi.mocked(triggerBlobDownload).mock.calls[1][1]).toBe('workspace-export.zip');
  });
});
