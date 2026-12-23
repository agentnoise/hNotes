/**
 * PDF viewer store (§55 Phase 2) — annotation state for the active PDF.
 *
 * Holds the loaded annotations, the active annotation tool, and the current
 * selection. Mutations schedule a debounced whole-document save to the sidecar
 * (annotations are original user data — see §55). Svelte 5 runes; getters/
 * actions exported, never the `$state` directly.
 *
 * Scoped to one PDF at a time: `loadAnnotations(pdf, root)` (called by
 * `PdfViewer` on mount) replaces the state for the newly opened PDF.
 */
import { getPdfAnnotations, savePdfAnnotations } from '@api/client';
import type { PdfAnnotation } from '@app-types/index';
import { showToast } from '@stores/toast.svelte';
import { keepTab } from '@stores/tabs.svelte';
import { safeGetItem, safeSetItem } from '@utils/storage';

export type PdfTool = 'none' | 'note' | 'highlight';

const SAVE_DEBOUNCE_MS = 500;
/** Default sticky-note color (§55 spec: amber). */
export const DEFAULT_NOTE_COLOR = '#ffd400';
/** Default highlight color (soft yellow; rendered with multiply blend). */
export const DEFAULT_HIGHLIGHT_COLOR = '#ffe066';

const FACING_KEY = 'hnotes-pdf-facing';

let facing = $state(safeGetItem(FACING_KEY) === 'true');
let pdfPath = $state<string | null>(null);
let root = $state<string | undefined>(undefined);
let annotations = $state<PdfAnnotation[]>([]);
let activeTool = $state<PdfTool>('none');
let selectedId = $state<string | null>(null);
let loading = $state(false);

/** §55 Phase 2c — a reactive deep-link request (`[[file.pdf#page=N]]` /
 *  `#anno=ID`). PdfViewer watches this and jumps to the page / selects the
 *  annotation when it matches the open PDF. `nonce` lets the same target be
 *  re-requested (e.g. clicking the link twice). */
let deepLink = $state<{ path: string; page?: number; anno?: string; nonce: number } | null>(null);

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Bumped on each load so a stale in-flight fetch can't clobber newer state. */
let loadVersion = 0;

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `anno-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

// --- Getters ---

export function getAnnotations(): PdfAnnotation[] {
  return annotations;
}

export function annotationsForPage(page: number): PdfAnnotation[] {
  return annotations.filter((a) => a.page === page);
}

export function getActiveTool(): PdfTool {
  return activeTool;
}

export function getSelectedId(): string | null {
  return selectedId;
}

export function getSelected(): PdfAnnotation | null {
  return annotations.find((a) => a.id === selectedId) ?? null;
}

/** All annotations in reading order. */
export function getAnnotationsInOrder(): PdfAnnotation[] {
  return [...annotations].sort((a, b) => a.page - b.page || a.created_at - b.created_at);
}

/** Whether two pages face each other where there is room (Notebook only;
 *  this device's choice). */
export function hasFacingPages(): boolean {
  return facing;
}

export function setFacingPages(next: boolean): void {
  facing = next;
  safeSetItem(FACING_KEY, String(next));
}

export function isLoadingAnnotations(): boolean {
  return loading;
}

/** The current deep-link request (PdfViewer consumes it reactively). */
export function getPdfDeepLink(): { path: string; page?: number; anno?: string; nonce: number } | null {
  return deepLink;
}

// --- Actions ---

/** Request a PDF deep-link jump (called from the wikilink click handler before
 *  the tab opens). PdfViewer applies it when the PDF at `path` is showing. */
export function requestPdfDeepLink(path: string, target: { page?: number; anno?: string }): void {
  deepLink = { path, page: target.page, anno: target.anno, nonce: (deepLink?.nonce ?? 0) + 1 };
}

/** Load annotations for a PDF, replacing any current state. */
export async function loadAnnotations(pdf: string, workspaceRoot?: string): Promise<void> {
  // A pending save belongs to the PDF being left: it must not run later,
  // against this one. When reloading the same PDF, it has to land first.
  const leaving = flushAnnotations();
  if (pdfPath === pdf) await leaving;
  pdfPath = pdf;
  root = workspaceRoot;
  activeTool = 'none';
  selectedId = null;
  annotations = [];
  loading = true;
  const version = ++loadVersion;
  try {
    const doc = await getPdfAnnotations(pdf, workspaceRoot);
    if (version !== loadVersion) return; // a newer load superseded us
    annotations = doc.annotations ?? [];
  } catch {
    if (version === loadVersion) annotations = [];
  } finally {
    if (version === loadVersion) loading = false;
  }
}

export function setActiveTool(tool: PdfTool): void {
  activeTool = tool;
}

export function toggleTool(tool: PdfTool): void {
  activeTool = activeTool === tool ? 'none' : tool;
}

export function select(id: string | null): void {
  selectedId = id;
}

/** Drop a sticky note at a page-relative (0..1) position; selects it. */
export function addNote(page: number, x: number, y: number): string {
  const now = Date.now();
  const anno: PdfAnnotation = {
    id: newId(),
    type: 'note',
    page,
    color: DEFAULT_NOTE_COLOR,
    comment: '',
    created_at: now,
    updated_at: now,
    position: { x, y },
  };
  annotations = [...annotations, anno];
  selectedId = anno.id;
  scheduleSave();
  return anno.id;
}

/** Create a text highlight from page-normalized rects; selects it. */
export function addHighlight(page: number, rects: number[][], selectedText: string): string {
  const now = Date.now();
  const anno: PdfAnnotation = {
    id: newId(),
    type: 'highlight',
    page,
    color: DEFAULT_HIGHLIGHT_COLOR,
    comment: '',
    created_at: now,
    updated_at: now,
    text_range: { rects },
    selected_text: selectedText,
  };
  annotations = [...annotations, anno];
  selectedId = anno.id;
  scheduleSave();
  return anno.id;
}

export function updateAnnotation(id: string, patch: Partial<PdfAnnotation>): void {
  annotations = annotations.map((a) =>
    a.id === id ? { ...a, ...patch, updated_at: Date.now() } : a,
  );
  scheduleSave();
}

export function deleteAnnotation(id: string): void {
  annotations = annotations.filter((a) => a.id !== id);
  if (selectedId === id) selectedId = null;
  scheduleSave();
}

/** Debounced whole-document persist. Best-effort; toasts on failure. */
function scheduleSave(): void {
  // Annotating keeps the PDF's preview tab.
  keepTab(pdfPath);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void flushSave();
  }, SAVE_DEBOUNCE_MS);
}

/** Save now if an edit is still waiting for the debounce. */
export async function flushAnnotations(): Promise<void> {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  await flushSave();
}

async function flushSave(): Promise<void> {
  saveTimer = null;
  if (!pdfPath) return;
  const path = pdfPath;
  const currentRoot = root;
  const snapshot = annotations;
  try {
    await savePdfAnnotations(path, snapshot, currentRoot);
  } catch {
    showToast('Could not save PDF annotations');
  }
}

/** The PDF whose annotations are loaded, or null. */
export function getAnnotatedPdf(): string | null {
  return pdfPath;
}

/** Load the annotations again, after the server changed them. */
export async function reloadAnnotations(): Promise<void> {
  if (pdfPath) await loadAnnotations(pdfPath, root);
}

/** Reset (test isolation). */
export function resetStore(): void {
  facing = safeGetItem(FACING_KEY) === 'true';
  pdfPath = null;
  root = undefined;
  annotations = [];
  activeTool = 'none';
  selectedId = null;
  loading = false;
  loadVersion = 0;
  deepLink = null;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}
