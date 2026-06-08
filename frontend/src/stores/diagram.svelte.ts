/**
 * Diagram store — state for loading, creating, and auto-saving
 * `.diagram` (Svelte Flow) files. Thin wrapper over the shared
 * `createCanvasStore` factory in `canvasStore.svelte.ts`; only the API
 * functions and the friendly label live here. The save loop, error
 * handling, and reactive state shape are inherited from the factory.
 */

import {
  createDiagram as apiCreateDiagram,
  getDiagram as apiGetDiagram,
  updateDiagram as apiUpdateDiagram,
} from '@api/client';
import type { CreateDiagramResponse, DiagramData } from '@app-types/index';
import { createCanvasStore } from './canvasStore.svelte';

// Lazy-wrap the API bindings so the factory only reads them on call,
// not at module-init. Some component tests mock `@api/client` partially
// and would throw on module load if these were passed by reference.
const store = createCanvasStore<DiagramData, CreateDiagramResponse>({
  label: 'diagram',
  apiGet: (path, root) => apiGetDiagram(path, root),
  apiUpdate: (path, data, root) => apiUpdateDiagram(path, data, root),
  apiCreate: (name, parentPath, root) =>
    apiCreateDiagram(name, parentPath, root),
});

export const getCurrentData = store.getCurrentData;
export const getCurrentPath = store.getCurrentPath;
export const isLoading = store.isLoading;
export const isSaving = store.isSaving;
export const isDirty = store.isDirty;
export const getError = store.getError;
export const getWorkspaceRoot = store.getWorkspaceRoot;
export const setWorkspaceRoot = store.setWorkspaceRoot;

export const loadDiagram = store.loadCanvas;
export const createDiagram = store.createCanvas;
export const scheduleSave = store.scheduleSave;
export const flushSave = store.flushSave;
export const clearDiagram = store.clearCanvas;
export const resetStore = store.resetStore;
