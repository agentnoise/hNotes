/**
 * Canvas-creation modal factory.
 *
 * Mirrors the backend's `CanvasSpec`-based handler unification (whiteboards
 * and diagrams share one set of generic handlers, parameterised by spec).
 * On the frontend, `createWhiteboardModal` and `createDiagramModal` had the
 * same shape too: open with optional parent path + afterCreate callback,
 * confirm with a name, default-name fallback, async create → strip
 * extension → fire callback → refreshTree → navigate.
 *
 * This factory bakes that flow in. Each per-type modal becomes a ~20 LOC
 * shim that holds a `CanvasModalSpec` and re-exports the factory's API
 * under the module's local naming.
 */

import { refreshTree } from './fileTree.svelte';
import { createModalStore } from './modalStore.svelte';

/** Per-canvas-type configuration consumed by the modal factory. */
export interface CanvasModalSpec {
  /** Used when the user submits a blank name (e.g. "Untitled Whiteboard"). */
  defaultName: string;
  /** File extension (without dot) to strip from the created path before
   *  calling the after-create callback. */
  extension: string;
  /** Backend creation entry point. Receives `(name, parentPath?)` and
   *  resolves with `{ path }` on success, null/undefined on failure. */
  create: (name: string, parentPath?: string) => Promise<{ path: string } | null | undefined>;
  /** Navigation entry point for the created canvas. */
  navigate: (path: string) => void;
}

/** Public API of a canvas-creation modal store. */
export interface CanvasModalStore {
  getIsOpen(): boolean;
  getParentPath(): string | undefined;
  open(folderPath?: string, callback?: (name: string) => void): void;
  close(): void;
  confirm(name: string): Promise<void>;
  resetStore(): void;
}

interface CanvasModalPayload {
  parentPath: string | undefined;
  afterCreate: ((name: string) => void) | null;
}

/**
 * Creates a canvas-creation modal store bound to `spec`. The returned
 * store handles open/close, async create + navigation, and the optional
 * `afterCreate(canvasName)` callback that fires BEFORE navigation (so
 * callers like the slash-command flow can insert a [[wikilink]] into
 * the current editor).
 */
export function createCanvasModalStore(spec: CanvasModalSpec): CanvasModalStore {
  const store = createModalStore<CanvasModalPayload>();

  return {
    getIsOpen(): boolean {
      return store.getIsOpen();
    },

    getParentPath(): string | undefined {
      return store.getPayload()?.parentPath;
    },

    open(folderPath?: string, callback?: (name: string) => void): void {
      store.open({
        parentPath: folderPath,
        afterCreate: callback ?? null,
      });
    },

    close(): void {
      store.close();
    },

    async confirm(name: string): Promise<void> {
      const payload = store.getPayload();
      store.close();

      const rawName = name.trim() || spec.defaultName;
      const res = await spec.create(rawName, payload?.parentPath);
      if (!res) return;

      if (payload?.afterCreate) {
        const extPattern = new RegExp(`\\.${spec.extension}$`);
        const canvasName = res.path.split('/').pop()?.replace(extPattern, '') ?? rawName;
        payload.afterCreate(canvasName);
      }

      await refreshTree();
      spec.navigate(res.path);
    },

    resetStore(): void {
      store.resetStore();
    },
  };
}
