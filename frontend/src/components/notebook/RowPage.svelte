<script lang="ts">
  /**
   * RowPage — one database row on the left page, a field per line. It edits
   * the same rows the table or board on the right shows.
   */
  import { tick, untrack } from 'svelte';
  import CellEditor from '@components/database/CellEditor.svelte';
  import RowText from '@components/notebook/RowText.svelte';
  import { deleteRows, getCurrentData, getCurrentSchema, isLoading, updateCell } from '@stores/database.svelte';
  import { closeBeside } from '@stores/notebook.svelte';
  import { cellValue, rowTitle, titleColumn } from '@utils/databaseRow';

  interface Props {
    id: string;
  }
  let { id }: Props = $props();

  const schema = $derived(getCurrentSchema());
  const row = $derived(getCurrentData()?.find((r) => r.id === id) ?? null);
  const columns = $derived(schema?.columns ?? []);
  const title = $derived(row ? rowTitle(row, columns) : '');

  let page: HTMLElement | null = $state(null);

  // Deleted, here or somewhere else.
  $effect(() => {
    if (schema && !isLoading() && !row) untrack(closeBeside);
  });

  // A new row starts at its name.
  $effect(() => {
    void id;
    untrack(() => {
      if (title) return;
      const name = titleColumn(columns);
      if (name?.type === 'text') void tick().then(() => page?.querySelector<HTMLElement>(`[id="field-${name.id}"]`)?.focus());
    });
  });
</script>

{#if schema && row}
  {@const database = schema.id}
  <section class="row-page" aria-label={title || 'Untitled'} bind:this={page}>
    <header class="row-page__head">
      <h2 class="row-page__name">{title || 'Untitled'}</h2>
      <button type="button" class="row-page__button" onclick={closeBeside}>Fold away</button>
    </header>
    {#key id}
      <dl class="row-page__fields">
        {#each columns as column (column.id)}
          <dt><label for="field-{column.id}">{column.name}</label></dt>
          <dd>
            {#if column.type === 'text'}
              <RowText
                id="field-{column.id}"
                value={String(cellValue(row, column) ?? '')}
                onSave={(text) => updateCell(database, id, column.id, text)}
              />
            {:else}
              <CellEditor value={cellValue(row, column)} {column} onSave={(value) => updateCell(database, id, column.id, value)} />
            {/if}
          </dd>
        {/each}
      </dl>
    {/key}
    <button type="button" class="row-page__button row-page__delete" onclick={() => deleteRows(database, [id])}>Delete row</button>
  </section>
{/if}

<style>
  .row-page {
    box-sizing: border-box;
    height: 100%;
    overflow: auto;
    padding: 24px 28px 28px;
  }

  .row-page__head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 18px;
  }

  .row-page__name {
    margin: 0;
    font-family: var(--font-disp);
    font-size: 30px;
    font-weight: 800;
    line-height: 1.15;
    color: var(--color-text-heading);
    overflow-wrap: anywhere;
  }

  .row-page__button {
    flex: none;
    padding: 7px 13px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .row-page__button:hover {
    background: var(--color-surface-hover);
  }

  .row-page__delete {
    margin-top: 24px;
    color: var(--color-danger);
  }

  .row-page__fields {
    display: grid;
    grid-template-columns: minmax(72px, 30%) minmax(0, 1fr);
    gap: 10px 16px;
    margin: 0;
  }

  .row-page__fields dt {
    padding-top: 6px;
    color: var(--color-text-secondary);
    overflow-wrap: anywhere;
  }

  .row-page__fields dd {
    position: relative;
    min-width: 0;
    margin: 0;
    padding: 6px 0;
  }
</style>
