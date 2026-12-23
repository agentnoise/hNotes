import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockGet = vi.fn();
const mockSave = vi.fn();

vi.mock('@api/client', () => ({
  getPdfAnnotations: (...args: unknown[]) => mockGet(...args),
  savePdfAnnotations: (...args: unknown[]) => mockSave(...args),
}));
vi.mock('@stores/toast.svelte', () => ({ showToast: vi.fn() }));

import {
  loadAnnotations,
  reloadAnnotations,
  flushAnnotations,
  getAnnotations,
  annotationsForPage,
  addNote,
  addHighlight,
  updateAnnotation,
  deleteAnnotation,
  select,
  getSelectedId,
  getActiveTool,
  toggleTool,
  resetStore,
  requestPdfDeepLink,
  getPdfDeepLink,
} from './pdfViewer.svelte';

describe('pdfViewer store — annotations (§55 Phase 2)', () => {
  beforeEach(() => {
    resetStore();
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockGet.mockResolvedValue({ schema_version: 1, pdf_path: 'p.pdf', annotations: [] });
    mockSave.mockResolvedValue(undefined);
  });

  it('loads annotations for a PDF', async () => {
    mockGet.mockResolvedValue({
      schema_version: 1,
      pdf_path: 'p.pdf',
      annotations: [{ id: 'x', type: 'note', page: 1, color: '#ffd400', comment: 'hi', created_at: 1, updated_at: 1, position: { x: 0.5, y: 0.5 } }],
    });
    await loadAnnotations('p.pdf', '/root');
    expect(mockGet).toHaveBeenCalledWith('p.pdf', '/root');
    expect(getAnnotations()).toHaveLength(1);
  });

  it('addNote creates a note, selects it, and schedules a save', async () => {
    await loadAnnotations('p.pdf');
    const id = addNote(2, 0.25, 0.75);
    const annos = getAnnotations();
    expect(annos).toHaveLength(1);
    expect(annos[0]).toMatchObject({ id, type: 'note', page: 2, position: { x: 0.25, y: 0.75 } });
    expect(getSelectedId()).toBe(id);

    // Debounced save fires after the timer.
    await vi.advanceTimersByTimeAsync(600);
    expect(mockSave).toHaveBeenCalledWith('p.pdf', expect.arrayContaining([expect.objectContaining({ id })]), undefined);
  });

  it('opening another PDF saves a waiting edit to the PDF it was made on', async () => {
    await loadAnnotations('a.pdf');
    const id = addNote(1, 0.1, 0.1);
    await loadAnnotations('b.pdf');
    await vi.advanceTimersByTimeAsync(600);
    expect(mockSave.mock.calls).toEqual([['a.pdf', [expect.objectContaining({ id })], undefined]]);
  });

  it('flushAnnotations saves a waiting edit once, and nothing when there is none', async () => {
    await loadAnnotations('a.pdf');
    await flushAnnotations();
    expect(mockSave).not.toHaveBeenCalled();
    addNote(1, 0.1, 0.1);
    await flushAnnotations();
    await vi.advanceTimersByTimeAsync(600);
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('reloading saves a waiting edit before it reads', async () => {
    await loadAnnotations('a.pdf', '/root');
    addNote(1, 0.1, 0.1);
    mockGet.mockClear();
    await reloadAnnotations();
    expect(mockGet).toHaveBeenCalledWith('a.pdf', '/root');
    expect(mockSave.mock.invocationCallOrder[0]).toBeLessThan(mockGet.mock.invocationCallOrder[0]);
  });

  it('annotationsForPage filters by page', async () => {
    await loadAnnotations('p.pdf');
    addNote(1, 0.1, 0.1);
    addNote(3, 0.2, 0.2);
    expect(annotationsForPage(1)).toHaveLength(1);
    expect(annotationsForPage(3)).toHaveLength(1);
    expect(annotationsForPage(2)).toHaveLength(0);
  });

  it('updateAnnotation merges fields and bumps updated_at', async () => {
    await loadAnnotations('p.pdf');
    const id = addNote(1, 0.1, 0.1);
    const before = getAnnotations()[0].updated_at;
    vi.advanceTimersByTime(5);
    updateAnnotation(id, { comment: 'edited', color: '#6fb1ff' });
    const a = getAnnotations()[0];
    expect(a.comment).toBe('edited');
    expect(a.color).toBe('#6fb1ff');
    expect(a.updated_at).toBeGreaterThanOrEqual(before);
  });

  it('deleteAnnotation removes it and clears selection', async () => {
    await loadAnnotations('p.pdf');
    const id = addNote(1, 0.1, 0.1);
    deleteAnnotation(id);
    expect(getAnnotations()).toHaveLength(0);
    expect(getSelectedId()).toBeNull();
  });

  it('toggleTool flips the active tool', () => {
    expect(getActiveTool()).toBe('none');
    toggleTool('note');
    expect(getActiveTool()).toBe('note');
    toggleTool('note');
    expect(getActiveTool()).toBe('none');
  });

  it('addHighlight creates a highlight with normalized rects and selects it', async () => {
    await loadAnnotations('p.pdf');
    const rects = [[0.1, 0.2, 0.6, 0.24]];
    const id = addHighlight(3, rects, 'quantum');
    const a = getAnnotations()[0];
    expect(a).toMatchObject({ id, type: 'highlight', page: 3, selected_text: 'quantum' });
    expect(a.text_range?.rects).toEqual(rects);
    expect(getSelectedId()).toBe(id);
    await vi.advanceTimersByTimeAsync(600);
    expect(mockSave).toHaveBeenCalled();
  });

  it('requestPdfDeepLink stores a target with an incrementing nonce', () => {
    expect(getPdfDeepLink()).toBeNull();
    requestPdfDeepLink('p.pdf', { page: 5 });
    const a = getPdfDeepLink();
    expect(a).toMatchObject({ path: 'p.pdf', page: 5 });
    requestPdfDeepLink('p.pdf', { anno: 'x1' });
    const b = getPdfDeepLink();
    expect(b).toMatchObject({ path: 'p.pdf', anno: 'x1' });
    expect(b!.nonce).toBeGreaterThan(a!.nonce);
  });

  it('select sets and clears the selection', async () => {
    await loadAnnotations('p.pdf');
    const id = addNote(1, 0.1, 0.1);
    select(null);
    expect(getSelectedId()).toBeNull();
    select(id);
    expect(getSelectedId()).toBe(id);
  });
});
