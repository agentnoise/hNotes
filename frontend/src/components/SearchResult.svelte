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
</script>

<button
  class="search-result"
  class:selected
  onclick={onclick}
  role="option"
  aria-selected={selected}
>
  <div class="search-result-title">{result.title}</div>
  <div class="search-result-path">{result.path}</div>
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
    color: var(--color-text-primary, #374151);
    transition: background-color 0.1s ease;
  }

  .search-result:hover {
    background: var(--color-search-result-hover, rgba(0, 0, 0, 0.05));
  }

  .search-result.selected,
  .search-result:focus-visible {
    background: var(--color-search-result-active, #eff6ff);
    outline: none;
  }

  .search-result-title {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search-result-path {
    font-size: 11px;
    color: var(--color-text-tertiary, #9ca3af);
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search-result-snippet {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
    line-height: 1.4;
    max-height: 3em;
    overflow: hidden;
    word-break: break-word;
  }

  .search-result-snippet :global(.search-highlight) {
    background: var(--color-search-snippet-highlight, #fef08a);
    border-radius: var(--border-radius-sm);
    padding: 0 1px;
    font-weight: 500;
    color: var(--color-text-primary, #374151);
  }
</style>