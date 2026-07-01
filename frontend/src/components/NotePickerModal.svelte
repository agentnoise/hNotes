<script lang="ts">
  /**
   * §59 Note picker — a fuzzy modal to choose a workspace `.md` note, used
   * when creating a whiteboard note node. Reuses the §65 quick-switcher's
   * pure flatten/rank helpers over the loaded file tree. Keyboard-first:
   * ↑/↓ move, Enter picks, Esc cancels.
   */
  import { getTree } from '@stores/fileTree.svelte';
  import { flattenNotes, rankNotes, type NoteEntry } from '@stores/quickSwitcher.svelte';

  interface Props {
    onPick: (path: string) => void;
    onCancel: () => void;
  }
  const { onPick, onCancel }: Props = $props();

  let query = $state('');
  let selected = $state(0);
  let inputEl = $state<HTMLInputElement | null>(null);

  // Only markdown notes are valid note-node targets.
  const notes = $derived(flattenNotes(getTree()).filter((n) => /\.md$/i.test(n.path)));
  const results = $derived(rankNotes(query, notes, notes.slice(0, 50)));

  $effect(() => {
    if (selected >= results.length) selected = Math.max(0, results.length - 1);
  });
  $effect(() => {
    inputEl?.focus();
  });

  function parentDir(path: string): string {
    const i = path.lastIndexOf('/');
    return i === -1 ? '' : path.slice(0, i);
  }

  function pick(note: NoteEntry): void {
    onPick(note.path);
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length) selected = (selected + 1) % results.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) selected = (selected - 1 + results.length) % results.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const note = results[selected];
      if (note) pick(note);
    }
  }

  function onOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) onCancel();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
<div class="np-overlay" onclick={onOverlayClick} onkeydown={onKeydown}>
  <div class="np" role="dialog" aria-modal="true" aria-label="Pick a note">
    <input
      bind:this={inputEl}
      bind:value={query}
      class="np-input"
      type="text"
      placeholder="Pick a note to embed…"
      autocomplete="off"
      spellcheck="false"
      aria-label="Note"
    />
    {#if results.length === 0}
      <div class="np-empty">No notes match.</div>
    {:else}
      <ul class="np-list" role="listbox">
        {#each results as note, i (note.path)}
          <li role="option" aria-selected={i === selected}>
            <button
              type="button"
              class="np-item"
              class:selected={i === selected}
              onclick={() => pick(note)}
              onmousemove={() => (selected = i)}
            >
              <span class="np-name">{note.name}</span>
              {#if parentDir(note.path)}<span class="np-path">{parentDir(note.path)}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .np-overlay {
    position: fixed;
    inset: 0;
    background: var(--color-overlay);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 12vh;
    z-index: var(--z-index-modal);
    animation: np-fade 0.12s ease-out;
  }
  .np {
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
  .np-input {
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
  .np-empty {
    padding: 16px;
    color: var(--color-text-tertiary);
    font-style: italic;
    font-size: 13px;
  }
  .np-list {
    list-style: none;
    margin: 0;
    padding: 4px;
    overflow-y: auto;
  }
  .np-item {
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
  .np-item.selected {
    background: var(--color-surface-hover);
  }
  .np-name {
    flex: 0 1 auto;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .np-path {
    flex: 1 1 auto;
    min-width: 0;
    text-align: right;
    font-size: 12px;
    color: var(--color-text-tertiary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @keyframes np-fade {
    from { opacity: 0; }
    to { opacity: 1; }
  }
</style>
