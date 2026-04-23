import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  listThemes,
  getTheme,
  createTheme,
  updateTheme,
  deleteTheme,
  getActiveTheme,
  setActiveTheme,
} from './themes';

const fetchMock = vi.fn();

describe('themes API client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  function mockResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
      headers: {
        get: (name: string) => headers?.[name] ?? null,
      },
    } as Response;
  }

  describe('listThemes', () => {
    it('returns array of theme summaries', async () => {
      const themes = [
        { id: 't1', name: 'Ocean', light_count: 5, dark_count: 5 },
        { id: 't2', name: 'Forest', light_count: 3, dark_count: 3 },
      ];
      fetchMock.mockResolvedValueOnce(mockResponse(themes));
      const result = await listThemes();
      expect(result).toEqual(themes);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/themes'),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  describe('getTheme', () => {
    it('returns a single theme with full property maps', async () => {
      const theme = {
        id: 't1',
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      fetchMock.mockResolvedValueOnce(mockResponse(theme));
      const result = await getTheme('t1');
      expect(result).toEqual(theme);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/themes/t1'),
        expect.any(Object),
      );
    });

    it('encodes theme id in URL', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({}));
      await getTheme('theme with spaces');
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain('/themes/theme%20with%20spaces');
    });
  });

  describe('createTheme', () => {
    it('POSTs theme data and returns created theme', async () => {
      const input = {
        name: 'Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      const response = { id: 't1', ...input };
      fetchMock.mockResolvedValueOnce(mockResponse(response));
      const result = await createTheme(input);
      expect(result).toEqual(response);
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'POST',
        body: JSON.stringify(input),
      });
    });
  });

  describe('updateTheme', () => {
    it('PUTs partial update and returns updated theme', async () => {
      const input = { name: 'Deep Ocean' };
      const response = {
        id: 't1',
        name: 'Deep Ocean',
        light: { '--color-bg': '#e0f7fa' },
        dark: { '--color-bg': '#006064' },
      };
      fetchMock.mockResolvedValueOnce(mockResponse(response));
      const result = await updateTheme('t1', input);
      expect(result).toEqual(response);
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'PUT',
        body: JSON.stringify(input),
      });
    });
  });

  describe('deleteTheme', () => {
    it('DELETEs theme by id', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(undefined, 204));
      await deleteTheme('t1');
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'DELETE',
      });
    });
  });

  describe('getActiveTheme', () => {
    it('returns active theme selection', async () => {
      const active = { theme_id: 't1', mode: 'dark' };
      fetchMock.mockResolvedValueOnce(mockResponse(active));
      const result = await getActiveTheme();
      expect(result).toEqual(active);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/themes/active'),
        expect.any(Object),
      );
    });
  });

  describe('setActiveTheme', () => {
    it('PUTs active theme and returns persisted selection', async () => {
      const input = { theme_id: 't1', mode: 'dark' as const };
      fetchMock.mockResolvedValueOnce(mockResponse(input));
      const result = await setActiveTheme(input);
      expect(result).toEqual(input);
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'PUT',
        body: JSON.stringify(input),
      });
    });

    it('supports null theme_id for default theme', async () => {
      const input = { theme_id: null, mode: 'light' as const };
      fetchMock.mockResolvedValueOnce(mockResponse(input));
      const result = await setActiveTheme(input);
      expect(result).toEqual(input);
      const [, options] = fetchMock.mock.calls[0];
      expect(options).toMatchObject({
        method: 'PUT',
        body: JSON.stringify(input),
      });
    });
  });
});
