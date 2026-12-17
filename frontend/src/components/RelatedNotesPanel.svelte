<script lang="ts">
  /**
   * RelatedNotesPanel — §51 Phase 3. A self-contained, fixed-position widget
   * (bottom-right) listing the notes most similar to the open note, by cosine
   * over stored embedding vectors. Renders nothing unless semantic search is
   * enabled for the workspace AND there are related notes, so it stays out of
   * the way when the feature is off or the note isn't indexed yet.
   */
  import { getRelatedNotes } from '@api/client';
  import type { RelatedNote } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { isSemanticEnabled } from '@stores/search.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  let related = $state<RelatedNote[]>([]);
  let expanded = $state(false);
  let requestId = 0;

  // Fetch neighbours whenever the open note changes (and semantic is on).
  $effect(() => {
    const currentPath = path;
    const enabled = isSemanticEnabled();
    related = [];
    if (!enabled || !currentPath) return;

    const id = ++requestId;
    const root = getActiveWorkspace()?.root_path;
    void getRelatedNotes(currentPath, root, 5)
      .then((results) => {
        if (id === requestId) related = results;
      })
      .catch(() => {
        // Best-effort — a missing index or transient error just hides the panel.
        if (id === requestId) related = [];
      });
  });

  function open(p: string): void {
    openTab(p, { preview: true });
  }
</script>

{#if related.length > 0}
  <div class="related" class:expanded>
    <button
      class="related-header"
      onclick={() => (expanded = !expanded)}
      aria-expanded={expanded}
    >
      <Sparkles size={13} strokeWidth={1.75} />
      <span class="related-title">Related notes</span>
      <span class="related-count">{related.length}</span>
      <span class="related-chevron"><ChevronDown size={14} strokeWidth={2} /></span>
    </button>

    {#if expanded}
      <ul class="related-list">
        {#each related as note}
          <li>
            <button class="related-item" onclick={() => open(note.path)} title={note.path}>
              <span class="related-item-title">{note.title}</span>
              <span class="related-item-snippet">{note.snippet}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .related {
    position: fixed;
    right: 16px;
    bottom: 16px;
    width: 280px;
    max-width: calc(100vw - 32px);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-modal);
    z-index: var(--z-index-dropdown, 50);
    overflow: hidden;
  }

  .related-header {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-text-secondary);
    font-size: 12px;
    font-weight: 600;
  }

  .related-title {
    flex: 1;
    text-align: left;
  }

  .related-count {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: var(--border-radius-sm);
    background: var(--color-interactive-light);
    color: var(--color-interactive);
  }

  .related-chevron {
    display: inline-flex;
    transition: transform 0.15s ease;
  }

  .related.expanded .related-chevron {
    transform: rotate(180deg);
  }

  .related-list {
    list-style: none;
    margin: 0;
    padding: 4px;
    border-top: 1px solid var(--color-border-primary);
    max-height: 40vh;
    overflow-y: auto;
  }

  .related-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 6px 8px;
    background: none;
    border: none;
    border-radius: var(--border-radius-sm);
    cursor: pointer;
    text-align: left;
    color: var(--color-text-primary);
  }

  .related-item:hover {
    background: var(--color-search-result-hover);
  }

  .related-item-title {
    font-size: 12px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .related-item-snippet {
    font-size: 11px;
    color: var(--color-text-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
