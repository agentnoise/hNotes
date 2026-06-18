<script lang="ts">
  import {
    getBacklinks,
    isScanning,
    getError,
  } from '@stores/backlinks.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import type { BacklinkEntry } from '@stores/backlinks.svelte';
  import LinkIcon from 'lucide-svelte/icons/link';
  import FileText from 'lucide-svelte/icons/file-text';

  interface Props {
    /** The current note path (used for navigation on backlink click) */
    currentPath?: string | null;
  }

  let { currentPath }: Props = $props();

  // Reactive derived values from store
  const backlinks = $derived(getBacklinks());
  const scanning = $derived(isScanning());
  const error = $derived(getError());

  /** Navigate to a backlink target note. openTab() triggers the
   *  activeTab→loadNote effect in App.svelte; navigateToPath alone only
   *  updates the URL and leaves the editor stuck on "Preparing editor…". */
  function navigateToBacklink(entry: BacklinkEntry): void {
    openTab(entry.path);
  }
</script>

{#if currentPath}
  <div class="backlinks-panel">
    <div class="backlinks-panel__header">
      <span class="backlinks-panel__title"><LinkIcon size={14} strokeWidth={1.75} /> Backlinks</span>
      {#if scanning}
        <span class="backlinks-panel__scanning">Scanning…</span>
      {/if}
    </div>

    {#if error}
      <div class="backlinks-panel__error">Error scanning backlinks: {error}</div>
    {:else if backlinks.length > 0}
      <ul class="backlinks-panel__list">
        {#each backlinks as entry}
          <li class="backlinks-panel__item">
            <button
              class="backlinks-panel__link"
              onclick={() => navigateToBacklink(entry)}
              title="Navigate to {entry.path}"
              aria-label="Navigate to {entry.name}"
            >
              <span class="backlinks-panel__icon"><FileText size={14} strokeWidth={1.75} /></span>
              <span class="backlinks-panel__name">{entry.name}</span>
              <span class="backlinks-panel__path">{entry.path}</span>
            </button>
          </li>
        {/each}
      </ul>
    {:else if !scanning}
      <div class="backlinks-panel__empty">No backlinks yet</div>
    {/if}
  </div>
{/if}

<style>
  .backlinks-panel {
    border-top: 1px solid var(--color-border-primary);
    padding: 0.75rem 1rem;
    background: var(--color-surface-secondary);
    flex-shrink: 0;
    max-height: 200px;
    overflow-y: auto;
  }

  .backlinks-panel__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.5rem;
  }

  .backlinks-panel__title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .backlinks-panel__scanning {
    font-size: 0.75rem;
    color: var(--color-text-tertiary);
  }

  .backlinks-panel__error {
    font-size: 0.8rem;
    color: var(--color-danger-bright);
    padding: 0.25rem 0;
  }

  .backlinks-panel__list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .backlinks-panel__item {
    margin: 0;
    padding: 0;
  }

  .backlinks-panel__link {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-backlink);
    cursor: pointer;
    font-size: 0.8rem;
    text-align: left;
    width: 100%;
    transition: background-color 0.1s ease;
  }

  .backlinks-panel__link:hover {
    background: var(--color-primary-subtle);
    text-decoration: underline;
  }

  .backlinks-panel__link:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }

  .backlinks-panel__icon {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    color: var(--color-text-secondary);
  }

  .backlinks-panel__name {
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .backlinks-panel__path {
    font-size: 0.7rem;
    color: var(--color-text-tertiary);
    margin-left: auto;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 40%;
  }

  .backlinks-panel__empty {
    font-size: 0.8rem;
    color: var(--color-text-tertiary);
    padding: 0.25rem 0;
  }
</style>
