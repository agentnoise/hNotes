<script lang="ts">
  /**
   * SearchPanel — full-text search UI for hnotes.
   *
   * Positioned in the sidebar area (not a modal overlay) so the editor
   * stays visible while searching. Supports keyboard navigation (arrows,
   * enter, escape) and Ctrl+K to open.
   */
  import {
    getQuery,
    getResults,
    isLoading,
    isReadingPdfs,
    getError,
    getIsOpen,
    getSelectedIndex,
    setQuery,
    selectUp,
    selectDown,
    selectCurrent,
    closeSearch,
    selectResult,
    isSemanticEnabled,
    getMode,
    setMode,
  } from '@stores/search.svelte';
  import type { SearchMode } from '@app-types/index';
  import SearchResultComponent from '@components/SearchResult.svelte';
  import Search from 'lucide-svelte/icons/search';

  /** Plain-language names for the §51 modes (hybrid / semantic / lexical). */
  const MODES: { value: SearchMode; label: string; hint: string }[] = [
    { value: 'hybrid', label: 'Best match', hint: 'Matching words and similar meaning, together' },
    { value: 'semantic', label: 'Similar meaning', hint: 'Notes about the same idea, even in other words' },
    { value: 'lexical', label: 'Exact words', hint: 'Only notes containing the words you typed' },
  ];

  let inputEl: HTMLInputElement | undefined = $state();

  // Close on Escape
  function handleKeydown(event: KeyboardEvent): void {
    if (!getIsOpen()) return;

    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        closeSearch();
        break;
      case 'ArrowDown':
        event.preventDefault();
        selectDown();
        break;
      case 'ArrowUp':
        event.preventDefault();
        selectUp();
        break;
      case 'Enter':
        event.preventDefault();
        selectCurrent();
        break;
    }
  }

  // Focus input when panel opens
  $effect(() => {
    if (getIsOpen() && inputEl) {
      // Use setTimeout to ensure DOM is ready
      setTimeout(() => inputEl?.focus(), 0);
    }
  });

  // Derived state for display
  let results = $derived(getResults());
  let query = $derived(getQuery());
  let loading = $derived(isLoading());
  let readingPdfs = $derived(isReadingPdfs());
  let error = $derived(getError());
  let selectedIndex = $derived(getSelectedIndex());
  let hasResults = $derived(results.length > 0);
  let showNoResults = $derived(!loading && query.trim().length > 0 && results.length === 0);
  let semanticEnabled = $derived(isSemanticEnabled());
  let mode = $derived(getMode());
</script>

{#if getIsOpen()}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="search-overlay" onclick={closeSearch}></div>
  <div class="search-panel" role="search" aria-label="Search notes">
    <div class="search-header">
      <span class="search-icon"><Search size={16} strokeWidth={1.75} /></span>
      <input
        bind:this={inputEl}
        type="text"
        class="search-input"
        placeholder="Search notes and PDFs..."
        value={query}
        oninput={(e) => setQuery(e.currentTarget.value)}
        onkeydown={handleKeydown}
        aria-label="Search notes"
      />
      <span class="search-shortcut-hint">Esc</span>
    </div>

    {#if semanticEnabled}
      <div class="search-mode" role="tablist" aria-label="Search mode">
        {#each MODES as m}
          <button
            type="button"
            role="tab"
            class="search-mode-chip"
            class:active={mode === m.value}
            aria-selected={mode === m.value}
            title={m.hint}
            onclick={() => setMode(m.value)}
          >
            {m.label}
          </button>
        {/each}
      </div>
    {/if}

    {#if error}
      <div class="search-error">{error}</div>
    {/if}

    {#if readingPdfs && !loading}
      <div class="search-reading" role="status">Still reading new PDFs. More results may appear.</div>
    {/if}

    {#if loading}
      <div class="search-loading">
        <div class="search-spinner"></div>
        <span>Searching...</span>
      </div>
    {:else if showNoResults}
      <div class="search-empty">No results found</div>
    {:else if hasResults}
      <div class="search-results" role="listbox">
        {#each results as result, i}
          <SearchResultComponent
            result={result}
            selected={i === selectedIndex}
            onclick={() => selectResult(result)}
          />
        {/each}
      </div>
    {:else if !query.trim()}
      <div class="search-empty">Type to search...</div>
    {/if}
  </div>
{/if}

<style>
  .search-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: var(--color-search-overlay);
    z-index: var(--z-index-dropdown, 50);
  }

  .search-panel {
    position: fixed;
    top: 60px;
    left: 50%;
    transform: translateX(-50%);
    width: 520px;
    max-width: 90vw;
    max-height: 70vh;
    background: var(--color-search-panel-bg);
    border: 1px solid var(--color-search-panel-border);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-modal);
    z-index: var(--z-index-popover, 51);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .search-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .search-icon {
    font-size: 16px;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }

  .search-input {
    flex: 1;
    border: none;
    outline: none;
    font-size: 15px;
    font-family: var(--font-sans);
    color: var(--color-text-primary);
    background: transparent;
  }

  .search-input::placeholder {
    color: var(--color-text-tertiary);
  }

  .search-shortcut-hint {
    font-size: 11px;
    padding: 2px 6px;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-tertiary);
    border: 1px solid var(--color-border-primary);
    flex-shrink: 0;
  }

  .search-mode {
    display: flex;
    gap: 4px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .search-mode-chip {
    font-size: 11px;
    font-weight: 500;
    padding: 3px 10px;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-tertiary);
    border: 1px solid var(--color-border-primary);
    cursor: pointer;
    transition:
      background-color 0.1s ease,
      color 0.1s ease;
  }

  .search-mode-chip:hover {
    color: var(--color-text-primary);
  }

  .search-mode-chip.active {
    background: var(--color-interactive-light);
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .search-results {
    flex: 1;
    overflow-y: auto;
    padding: 4px;
  }

  .search-empty {
    padding: 24px 16px;
    text-align: center;
    color: var(--color-text-tertiary);
    font-size: 13px;
  }

  .search-reading {
    padding: 8px 16px;
    font-size: 12px;
    color: var(--color-text-secondary);
  }

  .search-error {
    padding: 12px 16px;
    color: var(--color-danger);
    font-size: 13px;
    background: var(--color-danger-light);
    border-bottom: 1px solid var(--color-border-primary);
  }

  .search-loading {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 24px 16px;
    color: var(--color-text-tertiary);
    font-size: 13px;
  }

  .search-spinner {
    width: 16px;
    height: 16px;
    border: 2px solid var(--color-border-primary);
    border-top-color: var(--color-interactive);
    border-radius: 50%;
    animation: search-spin 0.6s linear infinite;
  }

  @keyframes search-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>