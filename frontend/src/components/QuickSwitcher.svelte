<script lang="ts">
  /**
   * §65 Quick Switcher (Ctrl/⌘+O). A scrim + top-anchored box that fuzzy-jumps
   * to a note by path/title. Keyboard-first: ↑/↓ move, Enter opens, Esc closes.
   * Empty query lists recently-open tabs. Mirrors CommandPalette's styling.
   */
  import {
    filterNotes,
    selectNote,
    closeSwitcher,
    type NoteEntry,
  } from '@stores/quickSwitcher.svelte';

  let query = $state('');
  let selected = $state(0);
  let inputEl = $state<HTMLInputElement | null>(null);

  const results = $derived(filterNotes(query));
  const isEmptyQuery = $derived(query.trim() === '');

  // Keep the selection in range as the list changes.
  $effect(() => {
    if (selected >= results.length) selected = Math.max(0, results.length - 1);
  });

  // Autofocus the input when mounted.
  $effect(() => {
    inputEl?.focus();
  });

  /** Split a workspace-relative path into its parent dir (for the subtitle). */
  function parentDir(path: string): string {
    const i = path.lastIndexOf('/');
    return i === -1 ? '' : path.slice(0, i);
  }

  function open(note: NoteEntry): void {
    selectNote(note.path);
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSwitcher();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length) selected = (selected + 1) % results.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) selected = (selected - 1 + results.length) % results.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const note = results[selected];
      if (note) open(note);
    }
  }

  function onOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) closeSwitcher();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
<div class="qs-overlay" onclick={onOverlayClick} onkeydown={onKeydown}>
  <div class="qs" role="dialog" aria-modal="true" aria-label="Quick switcher">
    <input
      bind:this={inputEl}
      bind:value={query}
      class="qs-input"
      type="text"
      placeholder="Jump to a note…"
      autocomplete="off"
      spellcheck="false"
      aria-label="Note"
    />
    {#if results.length === 0}
      <div class="qs-empty">{isEmptyQuery ? 'No recent notes.' : 'No notes match.'}</div>
    {:else}
      {#if isEmptyQuery}<div class="qs-section">Recent</div>{/if}
      <ul class="qs-list" role="listbox">
        {#each results as note, i (note.path)}
          <li role="option" aria-selected={i === selected}>
            <button
              type="button"
              class="qs-item"
              class:selected={i === selected}
              onclick={() => open(note)}
              onmousemove={() => (selected = i)}
            >
              <span class="qs-name">{note.name}</span>
              {#if parentDir(note.path)}<span class="qs-path">{parentDir(note.path)}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .qs-overlay {
    position: fixed;
    inset: 0;
    background: var(--color-overlay);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 12vh;
    z-index: var(--z-index-modal);
    animation: qs-fade 0.12s ease-out;
  }
  .qs {
    width: min(560px, 92vw);
    max-height: 60vh;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--modal-radius, 8px);
    box-shadow: var(--shadow-modal);
    overflow: hidden;
  }
  .qs-input {
    width: 100%;
    box-sizing: border-box;
    padding: 14px 16px;
    border: none;
    border-bottom: 1px solid var(--color-border-primary);
    background: transparent;
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 15px;
    outline: none;
  }
  .qs-empty {
    padding: 16px;
    color: var(--color-text-tertiary);
    font-style: italic;
    font-size: 13px;
  }
  .qs-section {
    padding: 8px 16px 2px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-tertiary);
  }
  .qs-list {
    list-style: none;
    margin: 0;
    padding: 4px;
    overflow-y: auto;
  }
  .qs-item {
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    text-align: left;
    padding: 8px 12px;
    border: none;
    border-radius: var(--border-radius-sm, 4px);
    background: transparent;
    color: var(--color-text-primary);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 14px;
  }
  .qs-item.selected {
    background: var(--color-surface-hover);
  }
  .qs-name {
    flex: 0 1 auto;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .qs-path {
    flex: 1 1 auto;
    min-width: 0;
    text-align: right;
    font-size: 12px;
    color: var(--color-text-tertiary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @keyframes qs-fade {
    from { opacity: 0; }
    to { opacity: 1; }
  }
</style>
