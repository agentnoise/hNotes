/**
 * Written-note store — state for loading, creating, and auto-saving
 * `.wnote` files (restricted Fabric.js canvas for hand-written notes).
 * Thin wrapper over the shared `createCanvasStore` factory, same as
 * the whiteboard store; only the API functions and the friendly label
 * differ.
 */

import {
  createWrittenNote as apiCreateWrittenNote,
  getWrittenNote as apiGetWrittenNote,
  updateWrittenNote as apiUpdateWrittenNote,
} from '@api/client';
import type {
  CreateWrittenNoteResponse,
  WrittenNoteData,
} from '@app-types/index';
import { createCanvasStore } from './canvasStore.svelte';

const store = createCanvasStore<WrittenNoteData, CreateWrittenNoteResponse>({
  label: 'written-note',
  apiGet: (path, root) => apiGetWrittenNote(path, root),
  apiUpdate: (path, data, root) => apiUpdateWrittenNote(path, data, root),
  apiCreate: (name, parentPath, root) =>
    apiCreateWrittenNote(name, parentPath, root),
});

export const getCurrentData = store.getCurrentData;
export const getCurrentPath = store.getCurrentPath;
export const isLoading = store.isLoading;
export const isSaving = store.isSaving;
export const isDirty = store.isDirty;
export const getError = store.getError;
export const getWorkspaceRoot = store.getWorkspaceRoot;
export const setWorkspaceRoot = store.setWorkspaceRoot;

export const loadWrittenNote = store.loadCanvas;
export const createWrittenNote = store.createCanvas;
export const scheduleSave = store.scheduleSave;
export const flushSave = store.flushSave;
export const clearWrittenNote = store.clearCanvas;
export const resetStore = store.resetStore;
