import { describe, it, expect } from 'vitest';
import { extractImageFiles, SUPPORTED_IMAGE_MIME } from '@utils/imageFiles';

function file(name: string, type: string): File {
  return new File(['x'], name, { type });
}

/** Build a DataTransfer-ish object good enough for extractImageFiles. */
function dt(opts: {
  files?: File[];
  items?: { kind: string; type: string; file?: File }[];
}): DataTransfer {
  return {
    files: (opts.files ?? []) as unknown as FileList,
    items: (opts.items ?? []).map((i) => ({
      kind: i.kind,
      type: i.type,
      getAsFile: () => i.file ?? null,
    })) as unknown as DataTransferItemList,
  } as DataTransfer;
}

describe('extractImageFiles', () => {
  it('returns [] for null', () => {
    expect(extractImageFiles(null)).toEqual([]);
  });

  it('returns supported image files from .files', () => {
    const png = file('a.png', 'image/png');
    const jpg = file('b.jpg', 'image/jpeg');
    const out = extractImageFiles(dt({ files: [png, jpg] }));
    expect(out).toEqual([png, jpg]);
  });

  it('ignores non-image files (guard against text/other pastes)', () => {
    const txt = file('notes.txt', 'text/plain');
    const pdf = file('doc.pdf', 'application/pdf');
    expect(extractImageFiles(dt({ files: [txt, pdf] }))).toEqual([]);
  });

  it('ignores unsupported image types (e.g. tiff)', () => {
    expect(
      extractImageFiles(dt({ files: [file('x.tiff', 'image/tiff')] })),
    ).toEqual([]);
  });

  it('falls back to items for clipboard screenshots', () => {
    const shot = file('shot.png', 'image/png');
    const out = extractImageFiles(
      dt({ items: [{ kind: 'file', type: 'image/png', file: shot }] }),
    );
    expect(out).toEqual([shot]);
  });

  it('does not read items when files already had images', () => {
    const png = file('a.png', 'image/png');
    const shot = file('shot.png', 'image/png');
    const out = extractImageFiles(
      dt({
        files: [png],
        items: [{ kind: 'file', type: 'image/png', file: shot }],
      }),
    );
    expect(out).toEqual([png]);
  });

  it('exposes the supported MIME set', () => {
    expect(SUPPORTED_IMAGE_MIME.has('image/webp')).toBe(true);
    expect(SUPPORTED_IMAGE_MIME.has('image/svg+xml')).toBe(true);
    expect(SUPPORTED_IMAGE_MIME.has('image/bmp')).toBe(false);
  });
});
