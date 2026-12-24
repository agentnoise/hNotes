import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/client', () => ({ listAssets: vi.fn(), uploadAsset: vi.fn() }));

import { listAssets, uploadAsset } from '@api/client';
import { copyArtwork } from './artwork';

const PICTURE = new Uint8Array([1, 2, 3, 4]);

function inWorkspace(...assets: { name: string; path: string; size: number }[]): void {
  vi.mocked(listAssets).mockResolvedValue({ assets } as Awaited<ReturnType<typeof listAssets>>);
}

describe('copyArtwork', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PICTURE)));
    vi.mocked(uploadAsset).mockResolvedValue({ path: '.assets/images/new.webp' } as Awaited<ReturnType<typeof uploadAsset>>);
  });

  it('uploads the picture under its own name', async () => {
    inWorkspace();
    expect(await copyArtwork('florence', '/notes')).toBe('.assets/images/new.webp');
    expect(fetch).toHaveBeenCalledWith('/art/florence.webp');
    const [file, root] = vi.mocked(uploadAsset).mock.calls[0];
    expect([file.name, file.type, file.size, root]).toEqual(['florence.webp', 'image/webp', 4, '/notes']);
  });

  it('uses a copy made before', async () => {
    inWorkspace({ name: 'florence.webp', path: '.assets/images/florence.webp', size: 4 });
    expect(await copyArtwork('florence')).toBe('.assets/images/florence.webp');
    expect(uploadAsset).not.toHaveBeenCalled();
  });

  it('does not take another picture that has the name', async () => {
    inWorkspace({ name: 'florence.webp', path: '.assets/images/florence.webp', size: 9 });
    expect(await copyArtwork('florence')).toBe('.assets/images/new.webp');
  });

  it('fails when the picture is not there', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    await expect(copyArtwork('gone')).rejects.toThrow('could not be loaded');
    expect(uploadAsset).not.toHaveBeenCalled();
  });
});
