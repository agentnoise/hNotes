<script lang="ts">
  /**
   * CellEditorUrl — URL input for database url cells.
   * Click-to-edit enters edit mode. Blur or Enter saves; Escape cancels.
   * Display mode shows a clickable link.
   */
  import type { ColumnDef } from '@app-types/index';

  interface Props {
    value: unknown;
    column: ColumnDef;
    onSave: (value: string) => void;
  }

  let { value, column, onSave }: Props = $props();

  let editing = $state(false);
  let editValue = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  const displayValue = $derived(typeof value === 'string' ? value : '');

  function startEdit(): void {
    editing = true;
    editValue = displayValue;
    requestAnimationFrame(() => {
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    });
  }

  function handleSave(): void {
    editing = false;
    onSave(editValue);
  }

  function handleCancel(): void {
    editing = false;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSave();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      handleCancel();
    }
  }

  function handleLinkClick(event: MouseEvent): void {
    event.stopPropagation();
  }

  /** A cell value is safe to render as a clickable href only if it parses as
   *  a URL AND the scheme is one of the navigation-safe ones. `new URL()`
   *  alone happily accepts `javascript:` / `data:` / `vbscript:` URLs — those
   *  are XSS sinks once placed in an `href` and clicked. */
  const SAFE_URL_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:', 'ftp:']);
  function isSafeUrl(url: string): boolean {
    if (!url) return false;
    try {
      const parsed = new URL(url);
      return SAFE_URL_SCHEMES.has(parsed.protocol);
    } catch {
      return false;
    }
  }
</script>

{#if editing}
  <input
    class="db-cell-input"
    type="url"
    bind:value={editValue}
    bind:this={inputEl}
    onblur={handleSave}
    onkeydown={handleKeydown}
    placeholder="https://..."
  />
{:else if displayValue && isSafeUrl(displayValue)}
  <a
    class="db-url-link"
    href={displayValue}
    target="_blank"
    rel="noopener noreferrer"
    onclick={handleLinkClick}
  >
    {displayValue}
  </a>
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-edit-hint" onclick={startEdit} role="button" tabindex="0">
  </span>
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <span class="db-cell-display" onclick={startEdit} role="button" tabindex="0">
    {#if displayValue}
      {displayValue}
    {:else}
      <span class="db-cell-placeholder">{column.name}</span>
    {/if}
  </span>
{/if}

<style>
  .db-cell-input {
    width: 100%;
    padding: 2px 4px;
    border: 1px solid var(--color-border-focus, #3b82f6);
    border-radius: var(--border-radius-sm);
    font-size: 13px;
    color: var(--color-text-primary, #374151);
    background: var(--color-surface-primary, #ffffff);
    outline: none;
    box-sizing: border-box;
  }

  .db-url-link {
    color: var(--color-text-link, #2563eb);
    text-decoration: none;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: block;
  }

  .db-url-link:hover {
    text-decoration: underline;
  }

  .db-cell-display {
    cursor: pointer;
    display: block;
    min-height: 1.4em;
  }

  .db-cell-edit-hint {
    display: none;
  }

  .db-cell-placeholder {
    color: var(--color-text-placeholder, #adb5bd);
    font-style: italic;
  }
</style>