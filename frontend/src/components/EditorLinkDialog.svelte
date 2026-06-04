<script lang="ts">
  /**
   * EditorLinkDialog — accessible link popover, lifted out of
   * EditorToolbar.svelte. Replaces the old `window.prompt` UX with an
   * inline input + Apply/Cancel buttons and proper keyboard handling.
   *
   * The dialog only ever appears when the toolbar's Link button is
   * clicked; the toolbar feeds the current href in via `initialUrl`
   * (or `https://` when the cursor isn't already inside a link) and
   * the dialog hands back the user's intent via `onApply` /
   * `onUnsetLink` / `onCancel`. The editor command chain (focus,
   * extendMarkRange, setLink) lives at the call site so we never
   * import the editor type here.
   *
   * `isSafeLinkUrl` (from `@utils/urlSafety`) is the small scheme-
   * allow check that prevents `javascript:` / `data:` / `vbscript:`
   * from sneaking into the href. Relative paths and bare hostnames
   * are allowed — this is for note link text, not for rendering
   * arbitrary user input.
   */
  import { isSafeLinkUrl } from '@utils/urlSafety';

  interface Props {
    /** Whether the dialog is visible. */
    open: boolean;
    /** Initial value for the URL input. The parent computes this from
     *  `editor.getAttributes('link').href` and falls back to `https://`. */
    initialUrl: string;
    /** Commit a non-empty URL after the scheme check passes. */
    onApply: (url: string) => void;
    /** Commit an empty URL — parent should unset the link. */
    onUnsetLink: () => void;
    /** Dialog closed without committing. */
    onCancel: () => void;
  }

  let { open, initialUrl, onApply, onUnsetLink, onCancel }: Props = $props();

  /** Local input buffer. Re-syncs to `initialUrl` each time the dialog
   *  is re-opened, so the parent doesn't have to bind it through. */
  let linkUrl = $state('');
  let lastOpen = false;
  $effect(() => {
    if (open && !lastOpen) {
      linkUrl = initialUrl;
    }
    lastOpen = open;
  });

  function submit(): void {
    const url = linkUrl.trim();
    if (url === '') {
      onUnsetLink();
    } else if (isSafeLinkUrl(url)) {
      onApply(url);
    }
    // Unsafe URL: keep the dialog open so the user notices and edits.
  }

  function cancel(): void {
    linkUrl = '';
    onCancel();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  }
</script>

{#if open}
  <div class="link-dialog" role="dialog" aria-label="Insert link">
    <label class="link-dialog__label" for="link-url-input">URL</label>
    <input
      id="link-url-input"
      class="link-dialog__input"
      type="url"
      bind:value={linkUrl}
      onkeydown={onKeydown}
      placeholder="https://"
      autofocus
    />
    <button class="link-dialog__btn link-dialog__btn--submit" onclick={submit}>
      Apply
    </button>
    <button class="link-dialog__btn link-dialog__btn--cancel" onclick={cancel}>
      Cancel
    </button>
  </div>
{/if}

<style>
  /* Match the pre-extraction look in EditorToolbar.svelte so the
     dialog blends with the toolbar's bottom edge. Class names are
     unchanged so any global theme overrides keep working. */
  .link-dialog {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-interactive-subtle, #eff6ff);
  }
  .link-dialog__label {
    font-size: 0.8rem;
    color: var(--color-text-secondary, #6b7280);
    font-weight: 500;
  }
  .link-dialog__input {
    flex: 1;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: var(--border-radius-sm);
    font-size: 0.85rem;
    min-width: 200px;
    background: var(--color-surface-primary, #ffffff);
  }
  .link-dialog__input:focus {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: -1px;
    border-color: var(--color-border-focus, #3b82f6);
  }
  .link-dialog__btn {
    padding: 0.3rem 0.6rem;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: var(--border-radius-sm);
    font-size: 0.8rem;
    cursor: pointer;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }
  .link-dialog__btn--submit {
    background: var(--color-interactive-hover, #2563eb);
    color: var(--color-text-inverse, #ffffff);
    border-color: var(--color-interactive-hover, #2563eb);
  }
  .link-dialog__btn--submit:hover {
    background: var(--color-interactive-active, #1d4ed8);
  }
  .link-dialog__btn--cancel:hover {
    background: var(--color-surface-tertiary, #f3f4f6);
  }
  .link-dialog__btn:focus-visible {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 1px;
  }
</style>
