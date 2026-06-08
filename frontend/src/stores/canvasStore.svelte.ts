/**
 * Generic canvas-document store factory for the whiteboard/diagram pair.
 *
 * `frontend/src/stores/whiteboard.svelte.ts` and
 * `frontend/src/stores/diagram.svelte.ts` were 95% line-for-line
 * identical — same $state shape (currentData/currentPath/loading/
 * saving/dirty/error/workspaceRoot), same debounced-save loop, same
 * load-with-404-fallback error handling. The only differences were the
 * TData type, the create-response type, the three API functions, and
 * the friendly label woven into error messages.
 *
 * Captures all of that into one factory. Each call creates a fresh
 * isolated rune scope (Svelte 5 $state inside a function returns
 * per-call reactive state).
 *
 * NOT used by `database.svelte.ts`. That store manages per-row
 * mutations, a separate kanban-vs-table view selector, and the
 * `dbRevision` re-render counter — none of which fit the
 * load-full-doc / debounce-save-full-doc shape this factory bakes in.
 * The cr_section's framing as "all three manage canvas-style state"
 * was the right intuition but database needs its own state machine.
 */

/** Debounce window for auto-save, in milliseconds. */
const SAVE_DEBOUNCE_MS = 1000;

/** Friendly status / error messages, with the document label injected. */
interface CanvasMessages {
  notFound: string;
  errorPrefix: (status: number, message: string) => string;
  failedToLoad: string;
  failedToCreate: string;
  failedToSave: string;
}

function buildMessages(label: string): CanvasMessages {
  const cap = label.charAt(0).toUpperCase() + label.slice(1);
  return {
    notFound: `${cap} not found`,
    errorPrefix: (status, message) => `Error ${status}: ${message}`,
    failedToLoad: `Failed to load ${label}`,
    failedToCreate: `Failed to create ${label}`,
    failedToSave: `Failed to save ${label}`,
  };
}

/** Options for [`createCanvasStore`]. */
export interface CanvasStoreOptions<TData, TCreateResponse> {
  /** Friendly singular noun for error messages (e.g. `"whiteboard"`,
   *  `"diagram"`). Capitalized automatically for sentence-leading
   *  messages like "Whiteboard not found". */
  label: string;
  /** `GET /<canvas-type>/*path` → loaded document. */
  apiGet: (path: string, root?: string) => Promise<TData>;
  /** `PUT /<canvas-type>/*path` with the serialized JSON body. Resolves
   *  on success; rejects on any non-OK status. */
  apiUpdate: (path: string, data: string, root?: string) => Promise<unknown>;
  /** `POST /<canvas-type>` → the create response (path + optional metadata).
   *  Both `name` and `parentPath` are forwarded as-is to the API. */
  apiCreate: (
    name?: string,
    parentPath?: string,
    root?: string,
  ) => Promise<TCreateResponse>;
}

/** The reactive API returned by [`createCanvasStore`]. */
export interface CanvasStore<TData, TCreateResponse> {
  // Reactive getters — call from inside a Svelte 5 reactive context.
  getCurrentData(): TData | null;
  getCurrentPath(): string | null;
  isLoading(): boolean;
  isSaving(): boolean;
  isDirty(): boolean;
  getError(): string | null;
  getWorkspaceRoot(): string;
  setWorkspaceRoot(root: string): void;
  // Operations.
  loadCanvas(path: string): Promise<void>;
  createCanvas(
    name?: string,
    parentPath?: string,
  ): Promise<TCreateResponse | null>;
  scheduleSave(serialized: string): void;
  flushSave(): Promise<void>;
  clearCanvas(): void;
  resetStore(): void;
}

/**
 * Creates one canvas-document store instance.
 *
 * Each call returns an isolated reactive scope — call once at module
 * top in the per-domain `<thing>.svelte.ts` file, then re-export the
 * methods with the domain-specific names callers already use.
 */
export function createCanvasStore<TData, TCreateResponse>(
  options: CanvasStoreOptions<TData, TCreateResponse>,
): CanvasStore<TData, TCreateResponse> {
  const messages = buildMessages(options.label);

  let currentData = $state<TData | null>(null);
  let currentPath = $state<string | null>(null);
  let loading = $state<boolean>(false);
  let saving = $state<boolean>(false);
  let dirty = $state<boolean>(false);
  let error = $state<string | null>(null);
  let workspaceRoot = $state<string>('');

  // Non-reactive: the pending body and its debounce timer.
  let pendingData: string | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingSave(): void {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    pendingData = null;
  }

  async function performSave(): Promise<void> {
    if (pendingData === null || currentPath === null) return;
    const data = pendingData;
    pendingData = null;
    saving = true;
    try {
      await options.apiUpdate(currentPath, data, workspaceRoot || undefined);
      // Only clear dirty if no newer change was queued while saving.
      if (pendingData === null) dirty = false;
    } catch (err) {
      error = err instanceof Error ? err.message : messages.failedToSave;
      // Keep the data pending so a later flush can retry.
      pendingData = data;
      dirty = true;
    } finally {
      saving = false;
    }
  }

  return {
    getCurrentData: () => currentData,
    getCurrentPath: () => currentPath,
    isLoading: () => loading,
    isSaving: () => saving,
    isDirty: () => dirty,
    getError: () => error,
    getWorkspaceRoot: () => workspaceRoot,
    setWorkspaceRoot: (root: string) => {
      workspaceRoot = root;
    },

    async loadCanvas(path: string): Promise<void> {
      cancelPendingSave();
      loading = true;
      error = null;
      currentData = null;
      currentPath = null;
      dirty = false;

      try {
        const data = await options.apiGet(path, workspaceRoot || undefined);
        currentData = data;
        currentPath = path;
      } catch (err) {
        if (err instanceof Error && 'status' in err) {
          const apiErr = err as Error & { status: number };
          error =
            apiErr.status === 404
              ? messages.notFound
              : messages.errorPrefix(apiErr.status, err.message);
        } else if (err instanceof Error) {
          error = err.message;
        } else {
          error = messages.failedToLoad;
        }
      } finally {
        loading = false;
      }
    },

    async createCanvas(
      name?: string,
      parentPath?: string,
    ): Promise<TCreateResponse | null> {
      error = null;
      try {
        return await options.apiCreate(
          name,
          parentPath,
          workspaceRoot || undefined,
        );
      } catch (err) {
        error = err instanceof Error ? err.message : messages.failedToCreate;
        return null;
      }
    },

    scheduleSave(serialized: string): void {
      pendingData = serialized;
      dirty = true;
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void performSave();
      }, SAVE_DEBOUNCE_MS);
    },

    async flushSave(): Promise<void> {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      await performSave();
    },

    clearCanvas(): void {
      cancelPendingSave();
      currentData = null;
      currentPath = null;
      loading = false;
      saving = false;
      dirty = false;
      error = null;
    },

    resetStore(): void {
      cancelPendingSave();
      currentData = null;
      currentPath = null;
      loading = false;
      saving = false;
      dirty = false;
      error = null;
      workspaceRoot = '';
    },
  };
}
