import { describe, it, expect, vi } from 'vitest';
import { validateEmojiSetJson, importFromFile, importFromUrl, checkIdConflict } from '@utils/emojiPackImport';
import type { EmojiSetSummary } from '@app-types/index';

const VALID_SET = {
  id: 'my-pack',
  name: 'My Pack',
  groups: [
    { name: 'Objects', emoji: ['📁', '📂', '📄'] },
    { name: 'People', emoji: ['👤', '👥'] },
  ],
};

describe('validateEmojiSetJson', () => {
  it('accepts a valid emoji set', () => {
    const result = validateEmojiSetJson(VALID_SET);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.id).toBe('my-pack');
      expect(result.data.name).toBe('My Pack');
      expect(result.data.groups).toHaveLength(2);
      expect(result.data.groups[0].emoji).toEqual(['📁', '📂', '📄']);
    }
  });

  it('rejects non-object input', () => {
    expect(validateEmojiSetJson(null).valid).toBe(false);
    expect(validateEmojiSetJson('string').valid).toBe(false);
    expect(validateEmojiSetJson(42).valid).toBe(false);
    expect(validateEmojiSetJson([]).valid).toBe(false);
  });

  it('rejects missing id', () => {
    const result = validateEmojiSetJson({ name: 'Pack', groups: [{ name: 'G', emoji: ['📁'] }] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('id');
  });

  it('rejects empty id', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: '' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('id');
  });

  it('rejects whitespace-only id', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: '   ' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('id');
  });

  it('rejects reserved id "default"', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: 'default' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('reserved');
  });

  it('rejects id with path separator /', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: 'path/sep' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('/');
  });

  it('rejects id with path separator \\', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: 'path\\sep' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('\\');
  });

  it('rejects id with ..', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: 'path..traversal' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('..');
  });

  it('rejects id with null byte', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: 'bad\0id' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('null');
  });

  it('rejects missing name', () => {
    const result = validateEmojiSetJson({ id: 'pack', groups: VALID_SET.groups });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('name');
  });

  it('rejects empty name', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, name: '' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('name');
  });

  it('rejects missing groups', () => {
    const result = validateEmojiSetJson({ id: 'pack', name: 'Pack' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('groups');
  });

  it('rejects empty groups array', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: [] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('at least one group');
  });

  it('rejects group without name', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: [{ emoji: ['📁'] }] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('name');
  });

  it('rejects group without emoji array', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: [{ name: 'G' }] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('emoji');
  });

  it('rejects emoji item that is not a string', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: [{ name: 'G', emoji: ['📁', 42] }] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('string');
  });

  it('ignores extra top-level keys', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, extra: 'ignored' });
    expect(result.valid).toBe(true);
  });

  it('trims whitespace from id and name', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: '  my-pack  ', name: '  My Pack  ' });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.id).toBe('my-pack');
      expect(result.data.name).toBe('My Pack');
    }
  });

  it('trims whitespace from group names', () => {
    const result = validateEmojiSetJson({
      ...VALID_SET,
      groups: [{ name: '  Objects  ', emoji: ['📁'] }],
    });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.groups[0].name).toBe('Objects');
    }
  });

  it('rejects empty string group name', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: [{ name: '', emoji: ['📁'] }] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('name');
  });

  it('rejects non-string id', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, id: 123 });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('id');
  });

  it('rejects non-string name', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, name: 42 });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('name');
  });

  it('rejects non-array groups', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: 'not-array' });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('groups');
  });

  it('rejects non-object group item', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: ['not-object'] });
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('must be an object');
  });

  it('accepts a group with empty emoji array', () => {
    const result = validateEmojiSetJson({ ...VALID_SET, groups: [{ name: 'Empty', emoji: [] }] });
    expect(result.valid).toBe(true);
  });
});

describe('importFromFile', () => {
  it('parses and validates a valid JSON file', async () => {
    const file = new File([JSON.stringify(VALID_SET)], 'pack.json', { type: 'application/json' });
    const result = await importFromFile(file);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.id).toBe('my-pack');
    }
  });

  it('rejects non-JSON file content', async () => {
    const file = new File(['not json'], 'pack.json', { type: 'text/plain' });
    const result = await importFromFile(file);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('could not parse');
  });

  it('rejects valid JSON that fails validation', async () => {
    const file = new File([JSON.stringify({ id: 'default', name: 'X', groups: [{ name: 'G', emoji: [] }] })], 'pack.json');
    const result = await importFromFile(file);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('reserved');
  });
});

describe('importFromUrl', () => {
  it('rejects javascript: URL', async () => {
    const result = await importFromUrl('javascript:alert(1)');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('unsafe protocol');
  });

  it('rejects data: URL', async () => {
    const result = await importFromUrl('data:text/plain,test');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('unsafe protocol');
  });

  it('rejects non-http URL', async () => {
    const result = await importFromUrl('ftp://example.com/pack.json');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('http');
  });

  it('fetches and validates a valid URL', async () => {
    const body = JSON.stringify(VALID_SET);
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(body),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await importFromUrl('https://example.com/pack.json');
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.id).toBe('my-pack');
    }

    vi.restoreAllMocks();
  });

  it('rejects HTTP error response', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: () => Promise.resolve(''),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await importFromUrl('https://example.com/missing.json');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('404');

    vi.restoreAllMocks();
  });

  it('rejects non-JSON response', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('not json'),
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await importFromUrl('https://example.com/pack.json');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('valid JSON');

    vi.restoreAllMocks();
  });

  it('handles network error', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', mockFetch);

    const result = await importFromUrl('https://example.com/pack.json');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('Failed to fetch URL');

    vi.restoreAllMocks();
  });

  it('handles timeout', async () => {
    const mockFetch = vi.fn().mockImplementation((_url: string, opts: { signal?: AbortSignal }) => {
      const error = new DOMException('The operation was aborted', 'AbortError');
      if (opts?.signal) throw error;
      throw error;
    });
    vi.stubGlobal('fetch', mockFetch);

    const result = await importFromUrl('https://example.com/pack.json');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('timed out');

    vi.restoreAllMocks();
  });

  it('rejects vbscript: URL', async () => {
    const result = await importFromUrl('vbscript:msgbox');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.error).toContain('unsafe protocol');
  });
});

describe('checkIdConflict', () => {
  const summaries: EmojiSetSummary[] = [
    { id: 'default', name: 'Default', group_count: 8, emoji_count: 160 },
    { id: 'existing', name: 'Existing Pack', group_count: 2, emoji_count: 30 },
  ];

  it('returns null when ID does not conflict', () => {
    expect(checkIdConflict('new-pack', summaries)).toBeNull();
  });

  it('returns error when ID matches existing pack', () => {
    const result = checkIdConflict('existing', summaries);
    expect(result).not.toBeNull();
    expect(result).toContain("already exists");
    expect(result).toContain("existing");
  });

  it('returns error when ID matches default', () => {
    const result = checkIdConflict('default', summaries);
    expect(result).not.toBeNull();
    expect(result).toContain("already exists");
  });

  it('returns null with empty summaries', () => {
    expect(checkIdConflict('any-id', [])).toBeNull();
  });
});