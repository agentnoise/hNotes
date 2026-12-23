<script lang="ts">
  /**
   * SearchResult — a single search result card displayed in the SearchPanel.
   *
   * Shows the note title (bold), path (muted), and snippet with <mark> tags
   * rendered as styled highlight elements.
   */
  import type { SearchResult } from '@app-types/index';
  import { sanitizeSnippet } from '@utils/searchSnippet';

  interface Props {
    result: SearchResult;
    selected: boolean;
    onclick: () => void;
  }

  let { result, selected, onclick }: Props = $props();

  let isPdf = $derived(result.path.toLowerCase().endsWith('.pdf'));
  // Where in the PDF: a click opens it there.
  let place = $derived(
    [result.anno && 'annotation', result.page && `page ${result.page}`].filter(Boolean).join(', '),
  );

  // §51 — surface *why* a result matched, but only when it's not a plain hybrid
  // hit (hybrid is the default, so a badge there is just noise).
  let badge = $derived(
    !isPdf && result.match_type && result.match_type !== 'hybrid' ? result.match_type : null,
  );
</script>

<button
  class="search-result"
  class:selected
  onclick={onclick}
  role="option"
  aria-selected={selected}
>
  <div class="search-result-title">
    <span>{result.title}</span>
    {#if badge}
      <span class="search-result-badge" class:semantic={badge === 'semantic'}>{badge}</span>
    {/if}
  </div>
  <div class="search-result-path">{result.path}{place ? ` · ${place}` : ''}</div>
  <div class="search-result-snippet">{@html sanitizeSnippet(result.snippet)}</div>
</button>

<style>
  .search-result {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 12px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    cursor: pointer;
    text-align: left;
    width: 100%;
    color: var(--color-text-primary);
    transition: background-color 0.1s ease;
  }

  .search-result:hover {
    background: var(--color-search-result-hover);
  }

  .search-result.selected,
  .search-result:focus-visible {
    background: var(--color-search-result-active);
    outline: none;
  }

  .search-result-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
  }

  .search-result-title > span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search-result-badge {
    flex-shrink: 0;
    font-size: 9px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 1px 5px;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-tertiary);
    border: 1px solid var(--color-border-primary);
  }

  .search-result-badge.semantic {
    background: var(--color-interactive-light);
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .search-result-path {
    font-size: 11px;
    color: var(--color-text-tertiary);
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search-result-snippet {
    font-size: 12px;
    color: var(--color-text-secondary);
    line-height: 1.4;
    max-height: 3em;
    overflow: hidden;
    word-break: break-word;
  }

  .search-result-snippet :global(.search-highlight) {
    background: var(--color-search-snippet-highlight);
    border-radius: var(--border-radius-sm);
    padding: 0 1px;
    font-weight: 500;
    color: var(--color-text-primary);
  }
</style>