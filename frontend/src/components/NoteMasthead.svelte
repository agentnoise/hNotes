<script lang="ts">
  /**
   * NoteMasthead — the editorial doc-meta row (spec §5).
   *
   * Renders above the editor/viewer body:
   *   {title}                        ← derived from the file path
   *   Updated 5h ago · 1,240 words · 6 min read
   *   #tag  #tag  #tag
   *   ─────────────────────────────────────────
   *
   * Computes word count + reading time from the raw markdown (minus the
   * YAML frontmatter block). Read-only — the title comes from the file
   * name, and renaming happens via the file-tree's existing rename flow.
   * Tags reflect `tags:` in frontmatter; clicking a pill is a no-op for
   * now (left for a future filter feature).
   */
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
  }

  let { title, updated = null, content }: Props = $props();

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

  {#if tags.length > 0}
    <div class="tags">
      {#each tags as tag (tag)}
        <span class="pill">{tag}</span>
      {/each}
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
  }

  .pill {
    font-family: var(--font-ui);
    font-size: 12px;
    padding: 3px 11px;
    border-radius: 999px;
    background: var(--color-surface-hover);
    border: 1px solid var(--color-border-primary);
    color: var(--color-text-secondary);
    line-height: 1.4;
  }

  .rule {
    height: 1px;
    background: var(--color-border-primary);
    border: none;
    margin: 34px 0 0;
  }
</style>
