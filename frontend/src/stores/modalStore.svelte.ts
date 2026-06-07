/**
 * Generic modal store factory.
 *
 * Captures the `isOpen` + `payload` shape that every modal store in this
 * project independently re-implemented. Each migrated store still owns
 * its domain-specific actions (confirm, cancel, async create) on top of
 * the factory — the factory is just the state shell.
 *
 * The cr_section recommended reusing `createFloatingMenuStore<T>` for
 * modals, but that factory is shaped for keyboard-navigable list menus
 * (items[], selectedIndex, commandCallback, decorationNode for
 * positioning). Modals don't have those — they have one optional
 * payload and a sync open/close action. This factory is the right
 * abstraction for the modal case.
 *
 * NOT used by:
 *   - createItemModal.svelte.ts — domain-specific confirm logic with
 *     a template-vs-blank async branching that dominates the file;
 *     forcing it through the factory would just hide that complexity.
 *   - createDatabaseModal.svelte.ts — same shape concern; the
 *     confirm path has database-specific recovery after partial
 *     template instantiation.
 *
 * Both have ~10 LOC of factory-able boilerplate against ~80 LOC of
 * custom logic each, so the trade isn't worth the indirection.
 *
 * For the canvas-creation pair (createWhiteboardModal +
 * createDiagramModal), use `createCanvasModalStore` in
 * canvasModalStore.svelte.ts instead — it bakes in the create →
 * refreshTree → navigate flow they both run.
 */

/** Reactive modal-state API: open/close + optional payload. */
export interface ModalStore<Payload> {
  /** True when the modal should be visible. Reactive when read from
   *  inside a Svelte 5 context. */
  getIsOpen(): boolean;
  /** Current payload, or null when the modal is closed or was opened
   *  with no payload. */
  getPayload(): Payload | null;
  /** Open the modal with the given payload. Replaces any previously
   *  set payload, even if the modal is already open. */
  open(payload: Payload): void;
  /** Open a payload-less modal. Equivalent to `open(null as any)` but
   *  type-clean for `ModalStore<void>` / no-payload modals. */
  openEmpty(): void;
  /** Close the modal and clear the payload. */
  close(): void;
  /** Same effect as `close()`. Provided under the name every other
   *  store in this codebase uses for the test-isolation hook. */
  resetStore(): void;
}

/**
 * Creates a modal store with the given payload type.
 *
 * Pass `void` for modals that don't carry state beyond is-open
 * (attributesModal, imagePicker). Pass a concrete type for modals
 * that carry data (wikilink target name, AI prompt config).
 */
export function createModalStore<Payload = void>(): ModalStore<Payload> {
  let isOpen = $state(false);
  let payload = $state<Payload | null>(null);

  return {
    getIsOpen: () => isOpen,
    getPayload: () => payload,
    open: (newPayload: Payload) => {
      payload = newPayload;
      isOpen = true;
    },
    openEmpty: () => {
      payload = null;
      isOpen = true;
    },
    close: () => {
      isOpen = false;
      payload = null;
    },
    resetStore: () => {
      isOpen = false;
      payload = null;
    },
  };
}
