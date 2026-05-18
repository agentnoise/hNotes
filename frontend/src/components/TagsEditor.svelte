<script lang="ts">
  /**
   * TagsEditor — a small popover for editing the tags in the current note's
   * YAML frontmatter. Accessible from the "Tags" toolbar button and the
   * /tags slash command.
   *
   * Uses setTagsInFrontmatter from frontmatter.ts to write tags back through
   * the noteEditor store, which handles frontmatter stripping/prepending.
   */
  import {
    getIsOpen,
    closeTagsEditor,
  } from '@stores/tagsEditor.svelte';
  import {
    getEditorContent,
    setEditorContent,
    isEditing,
  } from '@stores/noteEditor.svelte';
  import { extractTags, setTagsInFrontmatter } from '@utils/frontmatter';

  /** New tag input value */
  let newTag = $state('');

  /** Current tags from the editor content (reactive) */
  let currentTags = $derived.by(() => {
    if (!isEditing()) return [];
    return extractTags(getEditorContent());
  });

  /** Whether the editor is open */
  let open = $derived(getIsOpen());

  /** Reference to the tags editor container element */
  let tagsEditorEl: HTMLDivElement | null = $state(null);

  /** Add a new tag */
  function addTag(): void {
    const trimmed = newTag.trim();
    if (!trimmed) return;
    if (currentTags.includes(trimmed)) {
      newTag = '';
      return;
    }
    const content = getEditorContent();
    const updated = setTagsInFrontmatter(content, [...currentTags, trimmed]);
    setEditorContent(updated);
    newTag = '';
  }

  /** Remove a tag by index */
  function removeTag(index: number): void {
    const updatedTags = currentTags.filter((_, i) => i !== index);
    const content = getEditorContent();
    const updated = setTagsInFrontmatter(content, updatedTags);
    setEditorContent(updated);
  }

  /** Handle Enter key in tag input */
  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      addTag();
    } else if (event.key === 'Escape') {
      closeTagsEditor();
    }
  }

  /** Close the tags editor when clicking outside it */
  function handleClickOutside(event: MouseEvent): void {
    if (!tagsEditorEl) return;
    const target = event.target as HTMLElement;
    if (!tagsEditorEl.contains(target)) {
      closeTagsEditor();
    }
  }

  // Register click-outside listener when open
  $effect(() => {
    if (open) {
      const timer = setTimeout(() => {
        document.addEventListener('mousedown', handleClickOutside);
      }, 0);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  });
</script>

{#if open}
  <div class="tags-editor" role="dialog" aria-label="Edit tags" bind:this={tagsEditorEl}>
    <div class="tags-editor__header">
      <span class="tags-editor__title">Tags</span>
      <button
        class="tags-editor__close-btn"
        onclick={closeTagsEditor}
        title="Close"
        aria-label="Close tags editor"
      >
        &times;
      </button>
    </div>

    <div class="tags-editor__tags" role="group" aria-label="Current tags">
      {#if currentTags.length === 0}
        <span class="tags-editor__empty">No tags</span>
      {:else}
        {#each currentTags as tag, index}
          <span class="tags-editor__tag">
            {tag}
            <button
              class="tags-editor__tag-remove"
              onclick={() => removeTag(index)}
              title="Remove {tag}"
              aria-label="Remove tag {tag}"
            >
              &times;
            </button>
          </span>
        {/each}
      {/if}
    </div>

    <div class="tags-editor__input-row">
      <input
        class="tags-editor__input"
        type="text"
        bind:value={newTag}
        onkeydown={handleKeydown}
        placeholder="Add tag..."
        aria-label="Add tag"
      />
      <button
        class="tags-editor__add-btn"
        onclick={addTag}
        disabled={!newTag.trim()}
        title="Add tag"
        aria-label="Add tag"
      >
        +
      </button>
    </div>
  </div>
{/if}

<style>
  .tags-editor {
    display: flex;
    flex-direction: column;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
  }

  .tags-editor__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.4rem;
  }

  .tags-editor__title {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-secondary, #6b7280);
  }

  .tags-editor__close-btn {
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

  .tags-editor__close-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .tags-editor__tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 0.4rem;
  }

  .tags-editor__empty {
    font-size: 0.75rem;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .tags-editor__tag {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 6px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--modal-radius);
    background: var(--color-surface-secondary, #f9fafb);
    font-size: 0.75rem;
    color: var(--color-text-primary, #374151);
  }

  .tags-editor__tag-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    font-size: 0.7rem;
    line-height: 1;
  }

  .tags-editor__tag-remove:hover {
    background: var(--color-danger-light, #fef2f2);
    color: var(--color-danger, #dc2626);
  }

  .tags-editor__input-row {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .tags-editor__input {
    flex: 1;
    padding: 0.25rem 0.5rem;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: var(--border-radius-sm);
    font-size: 0.8rem;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }

  .tags-editor__input:focus {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: -1px;
    border-color: var(--color-border-focus, #3b82f6);
  }

  .tags-editor__add-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 1rem;
    line-height: 1;
  }

  .tags-editor__add-btn:hover:not(:disabled) {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .tags-editor__add-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>