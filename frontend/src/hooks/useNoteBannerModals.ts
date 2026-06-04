/**
 * NoteEditor banner-modal coordination.
 *
 * The banner UX is a small state machine across two modals:
 *
 *   - The picker prompt (`PromptModal` / `BannerImagePicker`) sets a
 *     path, fires `onSubmit`, and may also fire `onRemove` if the
 *     user clicks the prompt's Remove button.
 *   - The remove-confirm prompt (`ConfirmModal`) gates the actual
 *     frontmatter clear, since clearing-by-accident is mildly
 *     destructive.
 *
 * The state is `bannerPromptOpen` + `bannerRemoveConfirmOpen` plus
 * six handlers. Pre-extraction this lived inline at the top of
 * NoteEditor.svelte and added ~45 LOC to the orchestrator. The hook
 * pulls the handlers out as factory functions, keeping the two rune
 * flags in the calling component (runes only work in .svelte /
 * .svelte.ts files).
 *
 * The hook is a thin factory: `createBannerModalHandlers(ctx)`
 * returns the six callbacks. `ctx` carries the rune-flag refs
 * (mutated through Svelte's proxy) and three callbacks to bridge to
 * the noteEditor store: `getContent()` reads the current editor
 * content, `setBannerInContent(content, path)` is the frontmatter
 * util, and `setContent(updated)` pushes the new content back.
 */

export interface BannerModalFlags {
  promptOpen: boolean;
  removeConfirmOpen: boolean;
}

export interface BannerModalContext {
  /** Rune-backed flag pair. Mutate through the proxy. */
  flags: BannerModalFlags;
  /** Snapshot current editor content (frontmatter + body). */
  getContent: () => string;
  /** Push edited content back into the editor store. */
  setContent: (next: string) => void;
  /** Pure: rewrite the banner frontmatter field. Pass the path or
   *  null to clear. The hook never imports the frontmatter util
   *  directly so this stays testable with a plain mock. */
  setBannerInContent: (content: string, path: string | null) => string;
}

export interface BannerModalHandlers {
  /** Toolbar / picker handle clicked: open the prompt. */
  onSetBanner: () => void;
  /** Prompt submitted with a valid path. */
  onPromptSubmit: (path: string) => void;
  /** Prompt cancelled. */
  onPromptCancel: () => void;
  /** Remove button inside the prompt — closes the prompt and opens
   *  the confirm step. */
  onRemoveBanner: () => void;
  /** Remove confirmed. */
  onRemoveConfirm: () => void;
  /** Remove cancelled. */
  onRemoveCancel: () => void;
}

export function createBannerModalHandlers(
  ctx: BannerModalContext,
): BannerModalHandlers {
  function applyBanner(path: string | null): void {
    const content = ctx.getContent();
    const updated = ctx.setBannerInContent(content, path);
    ctx.setContent(updated);
  }

  return {
    onSetBanner() {
      ctx.flags.promptOpen = true;
    },
    onPromptSubmit(path) {
      ctx.flags.promptOpen = false;
      applyBanner(path);
    },
    onPromptCancel() {
      ctx.flags.promptOpen = false;
    },
    onRemoveBanner() {
      ctx.flags.promptOpen = false;
      ctx.flags.removeConfirmOpen = true;
    },
    onRemoveConfirm() {
      ctx.flags.removeConfirmOpen = false;
      applyBanner(null);
    },
    onRemoveCancel() {
      ctx.flags.removeConfirmOpen = false;
    },
  };
}
