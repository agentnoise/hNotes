import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/client', () => ({ getNote: vi.fn(), listAssets: vi.fn(), updateNote: vi.fn() }));
vi.mock('@utils/artwork', () => ({ copyArtwork: vi.fn(async (id: string) => `.assets/images/${id}.webp`) }));
vi.mock('./autoAttributesSeed', () => ({
  seedNewNoteContent: (content: string) => content,
  seedAutoAttributesIntoNote: vi.fn(async () => {}),
}));
const prefs = vi.hoisted(() => ({ from: 'off' }));
vi.mock('./editorPrefs.svelte', () => ({ getNewNotePicture: () => prefs.from }));

import { getNote, listAssets, updateNote } from '@api/client';
import { copyArtwork } from '@utils/artwork';
import { FOLDER_PICTURES } from '@constants/folderPictures';
import { extractBannerPath } from '@utils/frontmatter';
import { finishTemplateNote, newNoteContent } from './newNotePicture';

const MINE = '.assets/images/bench.jpg';

function images(...names: string[]): void {
  const assets = names.map((name) => ({ name, path: `.assets/images/${name}`, size: 1 }));
  vi.mocked(listAssets).mockResolvedValue({ assets } as Awaited<ReturnType<typeof listAssets>>);
}
const roll = (value: number) => vi.spyOn(Math, 'random').mockReturnValue(value);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.mocked(copyArtwork).mockImplementation(async (id) => `.assets/images/${id}.webp`);
  images('florence.webp', 'bench.jpg');
});

describe('newNoteContent', () => {
  it('leaves the note alone when off', async () => {
    prefs.from = 'off';
    expect(await newNoteContent('Hello', 'a.md', '/ws')).toBe('Hello');
    expect(listAssets).not.toHaveBeenCalled();
  });

  it('takes an artwork, copied into the workspace', async () => {
    prefs.from = 'artwork';
    roll(0);
    const content = await newNoteContent('Hello', 'a.md', '/ws');
    expect(extractBannerPath(content)).toBe(`.assets/images/${FOLDER_PICTURES[0].id}.webp`);
    expect(content).toContain('Hello');
    expect(copyArtwork).toHaveBeenCalledWith(FOLDER_PICTURES[0].id, '/ws');
  });

  it('does not take a copied artwork for an upload', async () => {
    prefs.from = 'uploads';
    for (const value of [0, 0.99]) {
      roll(value);
      expect(extractBannerPath(await newNoteContent('', 'a.md'))).toBe(MINE);
    }
  });

  it('can take either', async () => {
    prefs.from = 'both';
    roll(0);
    expect(extractBannerPath(await newNoteContent('', 'a.md'))).toBe(MINE);
    roll(0.999);
    expect(extractBannerPath(await newNoteContent('', 'a.md'))).toBe(`.assets/images/${FOLDER_PICTURES.at(-1)!.id}.webp`);
  });

  it('goes without when there are no uploads, or something fails', async () => {
    prefs.from = 'uploads';
    images();
    expect(await newNoteContent('Hello', 'a.md')).toBe('Hello');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(listAssets).mockRejectedValue(new Error('offline'));
    expect(await newNoteContent('Hello', 'a.md')).toBe('Hello');
  });
});

describe('finishTemplateNote', () => {
  const template = (content: string) =>
    vi.mocked(getNote).mockResolvedValue({ content, modified: 7 } as Awaited<ReturnType<typeof getNote>>);

  it('adds a picture to the note', async () => {
    prefs.from = 'uploads';
    template('---\nstatus: new\n---\nBody');
    await finishTemplateNote('a.md', '/ws');
    const [path, data, root] = vi.mocked(updateNote).mock.calls[0];
    expect([path, data.expected_modified, root]).toEqual(['a.md', 7, '/ws']);
    expect(extractBannerPath(data.content!)).toBe(MINE);
    expect(data.content).toContain('status: new');
  });

  it("keeps the template's own picture", async () => {
    prefs.from = 'uploads';
    template('---\nbanner: own.png\n---\nBody');
    await finishTemplateNote('a.md');
    expect(updateNote).not.toHaveBeenCalled();
  });
});
