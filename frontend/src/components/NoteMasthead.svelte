<script lang="ts">
  /**
   * NoteMasthead — the editorial doc-meta row (spec §5).
   *
   * Renders above the editor/viewer body:
   *   {title}                        ← derived from the file path
   *   Updated 5h ago · 1,240 words · 6 min read
   *   #tag  #tag  #tag  [+]
   *   ─────────────────────────────────────────
   *
   * Computes word count + reading time from the raw markdown (minus the
   * YAML frontmatter block). Title comes from the file name — renaming
   * still goes through the file-tree's existing rename flow.
   *
   * Tags: when `onAddTag` + `onRemoveTag` are provided, pills get a
   * hover-× to remove and a trailing [+] that expands to an inline input
   * (Enter to add, Esc/blur to cancel). When the props are omitted (e.g.
   * NoteViewer), pills render read-only.
   */
  import { tick } from 'svelte';
  import Plus from 'lucide-svelte/icons/plus';
  import X from 'lucide-svelte/icons/x';
  import { formatRelativeTime } from '@utils/format';
  import { extractTags, stripFrontmatter } from '@utils/frontmatter';

  interface Props {
    /** Display name for the note (file name minus extension). */
    title: string;
    /** Epoch millis of the most recent save, or null when not known. */
    updated?: number | null;
    /** Raw note content including any frontmatter — used to derive word
     *  count, reading time, and tag chips. */
    content: string;
    /** Add a new tag. When provided alongside `onRemoveTag`, the
     *  masthead enables inline tag editing. */
    onAddTag?: (tag: string) => void;
    /** Remove a tag by value. */
    onRemoveTag?: (tag: string) => void;
  }

  let { title, updated = null, content, onAddTag, onRemoveTag }: Props = $props();

  // Words-per-minute floor for "min read". 200 wpm is the commonly cited
  // average for prose reading; we round and clamp to ≥ 1 so very short
  // notes still get a credible value rather than "0 min read".
  const WPM = 200;

  const body = $derived(stripFrontmatter(content).body);
  const wordCount = $derived(
    body.trim().length === 0
      ? 0
      : body.trim().split(/\s+/).filter((w) => w.length > 0).length,
  );
  const readingMin = $derived(
    wordCount === 0 ? 0 : Math.max(1, Math.round(wordCount / WPM)),
  );
  const tags = $derived(extractTags(content));
  const updatedText = $derived(
    typeof updated === 'number' ? formatRelativeTime(updated) : null,
  );
  const wordsLabel = $derived(
    wordCount === 1 ? '1 word' : `${wordCount.toLocaleString()} words`,
  );
  const canEditTags = $derived(typeof onAddTag === 'function' && typeof onRemoveTag === 'function');

  // Inline add-tag input state
  let addingTag = $state(false);
  let newTagValue = $state('');
  let inputEl = $state<HTMLInputElement | null>(null);

  async function startAddTag(): Promise<void> {
    if (!canEditTags) return;
    addingTag = true;
    newTagValue = '';
    await tick();
    inputEl?.focus();
  }

  function commitAddTag(): void {
    const trimmed = newTagValue.trim();
    if (trimmed && !tags.includes(trimmed) && onAddTag) {
      onAddTag(trimmed);
    }
    newTagValue = '';
    // Stay in add mode so the user can chain multiple — Esc / blur exits.
    inputEl?.focus();
  }

  function cancelAddTag(): void {
    addingTag = false;
    newTagValue = '';
  }

  function handleInputKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitAddTag();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelAddTag();
    }
  }

  function removeTag(tag: string): void {
    if (onRemoveTag) onRemoveTag(tag);
  }
</script>

<header class="masthead">
  <h1 class="title">{title}</h1>

  <div class="meta">
    {#if updatedText}
      <span>Updated {updatedText}</span>
    {/if}
    {#if wordCount > 0}
      {#if updatedText}
        <span class="dot" aria-hidden="true"></span>
      {/if}
      <span>{wordsLabel}</span>
      <span class="dot" aria-hidden="true"></span>
      <span>{readingMin} min read</span>
    {/if}
  </div>

  {#if tags.length > 0 || canEditTags}
    <div class="tags">
      {#each tags as tag (tag)}
        <span class="pill" class:editable={canEditTags}>
          <span class="pill-label">{tag}</span>
          {#if canEditTags}
            <button
              type="button"
              class="pill-remove"
              onclick={() => removeTag(tag)}
              title="Remove {tag}"
              aria-label="Remove tag {tag}"
            >
              <X size={11} strokeWidth={2.25} />
            </button>
          {/if}
        </span>
      {/each}

      {#if canEditTags}
        {#if addingTag}
          <input
            bind:this={inputEl}
            bind:value={newTagValue}
            class="tag-input"
            type="text"
            placeholder="tag"
            aria-label="New tag"
            onkeydown={handleInputKeydown}
            onblur={cancelAddTag}
          />
        {:else}
          <button
            type="button"
            class="add-tag"
            onclick={startAddTag}
            title="Add tag"
            aria-label="Add tag"
          >
            <Plus size={12} strokeWidth={2.25} />
          </button>
        {/if}
      {/if}
    </div>
  {/if}

  <hr class="rule" />
</header>

<style>
  .masthead {
    margin: 0 0 22px;
  }

  .title {
    font-family: var(--font-read);
    font-size: 46px;
    line-height: 1.1;
    font-weight: 500;
    letter-spacing: -0.018em;
    color: var(--color-text-heading);
    margin: 0 0 16px;
  }

  .meta {
    display: flex;
    align-items: center;
    gap: 10px;
    font-family: var(--font-ui);
    font-size: 12.5px;
    color: var(--color-text-tertiary);
    flex-wrap: wrap;
  }

  .meta .dot {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: var(--color-text-tertiary);
    flex-shrink: 0;
  }

  .tags {
    margin-top: 18px;
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-ui);
    font-size: 12px;
    padding: 3px 11px;
    border-radius: 999px;
    background: var(--color-surface-hover);
    border: 1px solid var(--color-border-primary);
    color: var(--color-text-secondary);
    line-height: 1.4;
  }

  .pill.editable {
    padding-right: 4px;
  }

  .pill-label {
    line-height: 1.4;
  }

  .pill-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--color-text-tertiary);
    border-radius: 50%;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
  }

  .pill:hover .pill-remove,
  .pill-remove:focus-visible {
    opacity: 1;
  }

  .pill-remove:hover {
    background: var(--color-danger-ghost);
    color: var(--color-danger);
  }

  .add-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px dashed var(--color-border-secondary);
    background: transparent;
    color: var(--color-text-tertiary);
    border-radius: 999px;
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease, background 0.12s ease;
  }

  .add-tag:hover {
    color: var(--color-text-primary);
    border-color: var(--color-text-secondary);
    background: var(--color-surface-hover);
  }

  .tag-input {
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 1.4;
    padding: 3px 11px;
    width: 110px;
    border-radius: 999px;
    border: 1px solid var(--color-border-focus);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    outline: none;
  }

  .tag-input:focus {
    box-shadow: var(--shadow-focus-ring);
  }

  .rule {
    height: 1px;
    background: var(--color-border-primary);
    border: none;
    margin: 34px 0 0;
  }
</style>
