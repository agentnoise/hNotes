<script lang="ts">
  /**
   * DatabaseFilterChips — horizontal strip showing active filters as
   * removable chips. Only renders when at least one filter is active.
   *
   * Each chip carries the column name and either an operator+value
   * (eq/gt/lt for numbers, contains for text, Checked/Unchecked for
   * booleans) or one sub-chip per option (for select / multi_select
   * filters). The × on a sub-chip removes one option; the × on the
   * outer chip removes the whole filter.
   */
  import type { ActiveFilter } from '@hooks/useDatabaseSortFilter';
  import X from 'lucide-svelte/icons/x';

  interface Props {
    filters: ActiveFilter[];
    /** Remove the whole filter for the given column. */
    onRemoveFilter: (columnId: string) => void;
    /** Remove one option from a select / multi-select filter. The
     *  parent's hook decides whether removing the last option drops
     *  the whole filter. */
    onRemoveFilterOption: (columnId: string, option: string) => void;
  }

  let { filters, onRemoveFilter, onRemoveFilterOption }: Props = $props();
</script>

{#if filters.length > 0}
  <div class="db-filters-bar">
    {#each filters as filter (filter.columnId)}
      <span class="db-filter-chip">
        <span class="db-filter-chip-label">{filter.columnName}:</span>
        {#if Array.isArray(filter.value)}
          {#each filter.value as opt (opt)}
            <span class="db-filter-chip-option">
              {opt}
              <button class="db-filter-chip-remove" onclick={() => onRemoveFilterOption(filter.columnId, opt)} aria-label="Remove option">
                <X size={11} strokeWidth={2} />
              </button>
            </span>
          {/each}
        {:else if typeof filter.value === 'boolean'}
          {filter.value ? 'Checked' : 'Unchecked'}
        {:else if typeof filter.value === 'number'}
          {filter.operator === 'eq' ? '=' : filter.operator === 'gt' ? '>' : '<'} {filter.value}
        {:else}
          contains "{filter.value}"
        {/if}
        <button class="db-filter-chip-remove" onclick={() => onRemoveFilter(filter.columnId)} aria-label="Remove filter">
          <X size={11} strokeWidth={2} />
        </button>
      </span>
    {/each}
  </div>
{/if}

<style>
  .db-filters-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px 16px;
    border-bottom: 1px solid var(--color-db-border);
    background: var(--color-surface-secondary);
    flex-shrink: 0;
  }
  .db-filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    background: var(--color-db-add-btn-bg);
    color: var(--color-db-add-btn-text);
    border: 1px solid var(--color-db-border);
    border-radius: var(--border-radius-md);
    font-size: 12px;
  }
  .db-filter-chip-label {
    font-weight: 600;
  }
  .db-filter-chip-option {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 4px;
    background: var(--color-surface-primary);
    border-radius: var(--border-radius-sm);
  }
  .db-filter-chip-remove {
    background: transparent;
    border: none;
    color: inherit;
    font-size: 11px;
    cursor: pointer;
    padding: 0 2px;
    line-height: 1;
    opacity: 0.7;
  }
  .db-filter-chip-remove:hover {
    opacity: 1;
  }
</style>
