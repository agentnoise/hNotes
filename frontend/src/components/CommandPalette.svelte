<script lang="ts">
  /**
   * §65 Command Palette (⌘/). A scrim + top-anchored box that fuzzy-filters
   * the command registry. Keyboard-first: ↑/↓ move, Enter runs, Esc closes.
   * Closes before running so a command that opens a modal/settings takes focus.
   */
  import { filterCommands, closeCommandPalette, type Command } from '@stores/commands.svelte';

  let query = $state('');
  let selected = $state(0);
  let inputEl = $state<HTMLInputElement | null>(null);

  /** Where the cursor was, to give it back. */
  const before = document.activeElement as HTMLElement | null;

  function close(): void {
    closeCommandPalette();
    before?.focus({ preventScroll: true });
  }

  const results = $derived(filterCommands(query));

  // Keep the selection in range as the list changes.
  $effect(() => {
    if (selected >= results.length) selected = Math.max(0, results.length - 1);
  });

  // Autofocus the input when mounted.
  $effect(() => {
    inputEl?.focus();
  });

  function run(command: Command): void {
    close();
    command.run();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length) selected = (selected + 1) % results.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) selected = (selected - 1 + results.length) % results.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const command = results[selected];
      if (command) run(command);
    }
  }

  function onOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) close();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
<div class="cp-overlay" onclick={onOverlayClick} onkeydown={onKeydown}>
  <div class="cp" role="dialog" aria-modal="true" aria-label="Command palette">
    <input
      bind:this={inputEl}
      bind:value={query}
      class="cp-input"
      type="text"
      placeholder="Type a command…"
      autocomplete="off"
      spellcheck="false"
      aria-label="Command"
    />
    {#if results.length === 0}
      <div class="cp-empty">No commands match.</div>
    {:else}
      <ul class="cp-list" role="listbox">
        {#each results as command, i (command.id)}
          <li role="option" aria-selected={i === selected}>
            <button
              type="button"
              class="cp-item"
              class:selected={i === selected}
              onclick={() => run(command)}
              onmousemove={() => (selected = i)}
            >
              <span class="cp-group">{command.group}</span>
              <span class="cp-title">{command.title}</span>
              {#if command.keybinding}<kbd class="cp-key">{command.keybinding}</kbd>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .cp-overlay {
    position: fixed;
    inset: 0;
    background: var(--color-overlay);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 12vh;
    z-index: var(--z-index-modal);
    animation: cp-fade 0.12s ease-out;
  }
  .cp {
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
  .cp-input {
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
  .cp-empty {
    padding: 16px;
    color: var(--color-text-tertiary);
    font-style: italic;
    font-size: 13px;
  }
  .cp-list {
    list-style: none;
    margin: 0;
    padding: 4px;
    overflow-y: auto;
  }
  .cp-item {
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
  .cp-item.selected {
    background: var(--color-surface-hover);
  }
  .cp-group {
    flex: 0 0 auto;
    min-width: 84px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-tertiary);
  }
  .cp-title {
    flex: 1 1 auto;
  }
  .cp-key {
    flex: 0 0 auto;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--color-text-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    padding: 1px 5px;
  }
  @keyframes cp-fade {
    from { opacity: 0; }
    to { opacity: 1; }
  }
</style>
