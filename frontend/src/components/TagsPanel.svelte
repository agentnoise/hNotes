<script lang="ts">
  import {
    getTagsList,
    getSelectedTag,
    getTagNotesList,
    isTagsLoading,
    getTagsError,
    selectTag,
    clearTagSelection,
    fetchTags,
  } from '@stores/tags.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { safeGetItem, safeSetItem } from '@utils/storage';
  import { onMount } from 'svelte';

  interface Props {
    /** Whether the panel is visible */
    visible?: boolean;
  }

  let { visible = true }: Props = $props();

  /** Whether the panel is expanded (shows tag list) or collapsed (header only) */
  let expanded = $state<boolean>(false);

  // Reactive derived values
  const tags = $derived(getTagsList());
  const selectedTag = $derived(getSelectedTag());
  const tagNotes = $derived(getTagNotesList());
  const loading = $derived(isTagsLoading());
  const error = $derived(getTagsError());

  /** Total number of tags for the collapsed badge */
  const tagCount = $derived(tags.length);

  onMount(() => {
    // Read persisted expand/collapse state from localStorage
    const saved = safeGetItem('hnotes-tags-panel-expanded');
    if (saved === 'true') {
      expanded = true;
    }
    fetchTags();
  });

  /** Toggle panel expand/collapse and persist state */
  function toggleExpanded(): void {
    expanded = !expanded;
    safeSetItem('hnotes-tags-panel-expanded', String(expanded));
  }

  /** Handle clicking a tag in the list */
  function handleTagClick(tag: string): void {
    if (selectedTag === tag) {
      clearTagSelection();
    } else {
      selectTag(tag);
    }
  }

  /** Handle clicking a note in the tag results.
   *
   *  Opens the note as a tab — the activeTab→loadNote effect in App.svelte
   *  takes care of fetching the content and wiring up the editor. Calling
   *  `setSelectedPath()` alone only updates the tree highlight; the editor
   *  then sits on "Preparing editor…" forever because nothing kicked off
   *  the fetch. Mirrors FileTreeNode's note-click behavior. */
  function handleNoteClick(path: string): void {
    openTab(path);
  }

  /** Handle clearing the tag selection */
  function handleClearSelection(): void {
    clearTagSelection();
  }
</script>

{#if visible}
  <div class="tags-panel">
    <button
      class="tags-panel__header"
      onclick={toggleExpanded}
      aria-expanded={expanded}
      aria-label="Tags panel — {expanded ? 'collapse' : 'expand'} ({tagCount} {tagCount === 1 ? 'tag' : 'tags'})"
    >
      <span class="tags-panel__chevron" class:expanded>{expanded ? '▾' : '▸'}</span>
      <span class="tags-panel__title">Tags</span>
      {#if tagCount > 0}
        <span class="tags-panel__count-badge">{tagCount}</span>
      {/if}
      {#if selectedTag}
        <span class="tags-panel__active-tag">#{selectedTag}</span>
      {/if}
    </button>

    {#if expanded}
      <div class="tags-panel__body">
        {#if selectedTag}
          <div class="tags-panel__clear-row">
            <span class="tags-panel__selected-label">Filtering: #{selectedTag}</span>
            <button
              class="tags-panel__clear-btn"
              onclick={(e) => { e.stopPropagation(); handleClearSelection(); }}
              title="Clear tag filter"
              aria-label="Clear tag filter"
            >
              ×
            </button>
          </div>
        {/if}

        {#if error}
          <div class="tags-panel__error">{error}</div>
        {:else if loading && tags.length === 0}
          <div class="tags-panel__loading">Loading tags…</div>
        {:else if tags.length === 0}
          <div class="tags-panel__empty">No tags found</div>
        {:else}
          <div class="tags-panel__tags" role="group" aria-label="Filter notes by tag">
            {#each tags as tagItem (tagItem.tag)}
              <button
                class="tags-panel__tag"
                class:selected={selectedTag === tagItem.tag}
                aria-pressed={selectedTag === tagItem.tag}
                onclick={() => handleTagClick(tagItem.tag)}
                title="{tagItem.tag} ({tagItem.count} {tagItem.count === 1 ? 'note' : 'notes'})"
              >
                <span class="tags-panel__tag-name">{tagItem.tag}</span>
                <span class="tags-panel__tag-count">{tagItem.count}</span>
              </button>
            {/each}
          </div>
        {/if}

        {#if selectedTag}
          <div class="tags-panel__notes">
            <div class="tags-panel__notes-header">
              Notes tagged #{selectedTag}
            </div>
            {#if loading}
              <div class="tags-panel__loading">Loading notes…</div>
            {:else if tagNotes.length === 0}
              <div class="tags-panel__empty">No notes with this tag</div>
            {:else}
              <ul class="tags-panel__notes-list">
                {#each tagNotes as note (note.path)}
                  <li>
                    <button
                      class="tags-panel__note-item"
                      onclick={() => handleNoteClick(note.path)}
                      title={note.path}
                    >
                      {note.title}
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .tags-panel {
    display: flex;
    flex-direction: column;
    padding: 0;
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    flex-shrink: 0;
  }

  .tags-panel__header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border: none;
    background: none;
    cursor: pointer;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-secondary, #6b7280);
    transition: background 0.15s ease;
    width: 100%;
    text-align: left;
  }

  .tags-panel__header:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .tags-panel__chevron {
    font-size: 0.65rem;
    transition: transform 0.15s ease;
  }

  .tags-panel__chevron.expanded {
    transform: rotate(0deg);
  }

  .tags-panel__title {
    flex: 1;
  }

  .tags-panel__count-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: var(--border-radius-lg);
    background: var(--color-surface-tertiary, #f3f4f6);
    color: var(--color-text-secondary, #6b7280);
    font-size: 0.65rem;
    font-weight: 500;
    line-height: 1;
  }

  .tags-panel__active-tag {
    font-size: 0.65rem;
    color: var(--color-primary, #6366f1);
    font-weight: 500;
  }

  .tags-panel__body {
    padding: 0 0 8px;
  }

  .tags-panel__clear-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 12px 4px;
  }

  .tags-panel__selected-label {
    font-size: 0.7rem;
    color: var(--color-primary, #6366f1);
    font-weight: 500;
  }

  .tags-panel__clear-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    color: var(--color-text-secondary, #6b7280);
    cursor: pointer;
    font-size: 1rem;
    line-height: 1;
  }

  .tags-panel__clear-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .tags-panel__tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 0 12px;
  }

  .tags-panel__tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--modal-radius);
    background: var(--color-surface-secondary, #f9fafb);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 0.75rem;
    line-height: 1.4;
    transition: all 0.15s ease;
  }

  .tags-panel__tag:hover {
    background: var(--color-primary-light, #e0e7ff);
    border-color: var(--color-primary, #6366f1);
  }

  .tags-panel__tag.selected {
    background: var(--color-primary, #6366f1);
    border-color: var(--color-primary, #6366f1);
    color: var(--color-text-inverse, #ffffff);
  }

  .tags-panel__tag-name {
    font-weight: 500;
  }

  .tags-panel__tag-count {
    font-size: 0.65rem;
    opacity: 0.7;
  }

  .tags-panel__notes {
    margin-top: 8px;
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    padding: 6px 0 0;
  }

  .tags-panel__notes-header {
    padding: 0 12px 4px;
    font-size: 0.7rem;
    font-weight: 600;
    color: var(--color-text-secondary, #6b7280);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tags-panel__notes-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .tags-panel__note-item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 4px 12px;
    border: none;
    background: none;
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 0.8rem;
    line-height: 1.4;
    transition: background 0.15s ease;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tags-panel__note-item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .tags-panel__error,
  .tags-panel__loading,
  .tags-panel__empty {
    padding: 4px 12px;
    font-size: 0.75rem;
    color: var(--color-text-secondary, #6b7280);
  }

  .tags-panel__error {
    color: var(--color-danger, #dc2626);
  }
</style>
