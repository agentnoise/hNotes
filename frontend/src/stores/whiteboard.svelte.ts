/**
 * Whiteboard store — state for loading, creating, and auto-saving
 * `.whiteboard` (Fabric.js) files. Thin wrapper over the shared
 * `createCanvasStore` factory in `canvasStore.svelte.ts`; only the API
 * functions and the friendly label live here. The save loop, error
 * handling, and reactive state shape are inherited from the factory.
 */

import {
  createWhiteboard as apiCreateWhiteboard,
  getWhiteboard as apiGetWhiteboard,
  updateWhiteboard as apiUpdateWhiteboard,
} from '@api/client';
import type { CreateWhiteboardResponse, WhiteboardData } from '@app-types/index';
import { createCanvasStore } from './canvasStore.svelte';

// Lazy-wrap the API bindings so the factory only reads them on call,
// not at module-init. Some component tests mock `@api/client` partially
// and would throw on module load if these were passed by reference.
const store = createCanvasStore<WhiteboardData, CreateWhiteboardResponse>({
  label: 'whiteboard',
  apiGet: (path, root) => apiGetWhiteboard(path, root),
  apiUpdate: (path, data, root) => apiUpdateWhiteboard(path, data, root),
  apiCreate: (name, parentPath, root) =>
    apiCreateWhiteboard(name, parentPath, root),
});

export const getCurrentData = store.getCurrentData;
export const getCurrentPath = store.getCurrentPath;
export const isLoading = store.isLoading;
export const isSaving = store.isSaving;
export const isDirty = store.isDirty;
export const getError = store.getError;
export const getWorkspaceRoot = store.getWorkspaceRoot;
export const setWorkspaceRoot = store.setWorkspaceRoot;

export const loadWhiteboard = store.loadCanvas;
export const createWhiteboard = store.createCanvas;
export const scheduleSave = store.scheduleSave;
export const flushSave = store.flushSave;
export const clearWhiteboard = store.clearCanvas;
export const resetStore = store.resetStore;
