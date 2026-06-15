/**
 * Notebook store — state for loading, creating, and auto-saving
 * `.notebook` files (restricted Fabric.js canvas for hand-written
 * notes). Thin wrapper over the shared `createCanvasStore` factory,
 * same as the whiteboard store; only the API functions and the
 * friendly label differ.
 */

import {
  createNotebook as apiCreateNotebook,
  getNotebook as apiGetNotebook,
  updateNotebook as apiUpdateNotebook,
} from '@api/client';
import type { CreateNotebookResponse, NotebookData } from '@app-types/index';
import { createCanvasStore } from './canvasStore.svelte';

const store = createCanvasStore<NotebookData, CreateNotebookResponse>({
  label: 'notebook',
  apiGet: (path, root) => apiGetNotebook(path, root),
  apiUpdate: (path, data, root) => apiUpdateNotebook(path, data, root),
  apiCreate: (name, parentPath, root) =>
    apiCreateNotebook(name, parentPath, root),
});

export const getCurrentData = store.getCurrentData;
export const getCurrentPath = store.getCurrentPath;
export const isLoading = store.isLoading;
export const isSaving = store.isSaving;
export const isDirty = store.isDirty;
export const getError = store.getError;
export const getWorkspaceRoot = store.getWorkspaceRoot;
export const setWorkspaceRoot = store.setWorkspaceRoot;

export const loadNotebook = store.loadCanvas;
export const createNotebook = store.createCanvas;
export const scheduleSave = store.scheduleSave;
export const flushSave = store.flushSave;
export const clearNotebook = store.clearCanvas;
export const resetStore = store.resetStore;
