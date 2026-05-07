<script lang="ts">
  /**
   * DatabasesList — collapsible sidebar panel listing all databases.
   * Similar styling to TagsPanel. Clicking a database navigates to it.
   * Has a "+" button to create a new database.
   */
  import { onMount } from 'svelte';
  import {
    getDatabases,
    getIsLoading,
    getError,
    loadDatabases,
    refreshDatabases,
  } from '@stores/databasesList.svelte';
  import { navigateToDatabase } from '@stores/router.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { safeGetItem, safeSetItem } from '@utils/storage';

  /** Whether the panel is expanded (shows database list) or collapsed (header only) */
  let expanded = $state<boolean>(false);

  // Reactive derived values
  const databases = $derived(getDatabases());
  const loading = $derived(getIsLoading());
  const error = $derived(getError());

  /** Total number of databases for the collapsed badge */
  const dbCount = $derived(databases.length);

  /** Sorted databases by name (case-insensitive) */
  const sortedDatabases = $derived(
    [...databases].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  );

  onMount(() => {
    // Read persisted expand/collapse state from localStorage
    const saved = safeGetItem('hnotes-databases-panel-expanded');
    if (saved === 'true') {
      expanded = true;
    }
    loadDatabases();
  });

  /** Toggle panel expand/collapse and persist state */
  function toggleExpanded(): void {
    expanded = !expanded;
    safeSetItem('hnotes-databases-panel-expanded', String(expanded));
  }

  /** Handle clicking a database in the list */
  function handleDatabaseClick(dbId: string): void {
    navigateToDatabase(dbId);
  }

  /** Handle clicking the "+" button to create a new database */
  function handleCreateDatabase(): void {
    // After creation, refresh the databases list
    openCreateDatabaseModal(() => {
      refreshDatabases();
    });
  }
</script>

<div class="databases-panel">
  <button
    class="databases-panel__header"
    onclick={toggleExpanded}
    aria-expanded={expanded}
    aria-label="Databases panel — {expanded ? 'collapse' : 'expand'} ({dbCount} {dbCount === 1 ? 'database' : 'databases'})"
  >
    <span class="databases-panel__chevron" class:expanded>{expanded ? '▾' : '▸'}</span>
    <span class="databases-panel__title">Databases</span>
    {#if dbCount > 0}
      <span class="databases-panel__count-badge">{dbCount}</span>
    {/if}
  </button>

  {#if expanded}
    <div class="databases-panel__body">
      <button
        class="databases-panel__create-btn"
        onclick={handleCreateDatabase}
        title="Create a new database"
        aria-label="Create new database"
      >
        + New Database
      </button>

      {#if error}
        <div class="databases-panel__error">{error}</div>
      {:else if loading && databases.length === 0}
        <div class="databases-panel__loading">Loading databases…</div>
      {:else if databases.length === 0}
        <div class="databases-panel__empty">No databases yet. Use /database to create one.</div>
      {:else}
        <ul class="databases-panel__list">
          {#each sortedDatabases as db (db.id)}
            <li>
              <button
                class="databases-panel__item"
                onclick={() => handleDatabaseClick(db.id)}
                title={db.name}
              >
                🗃️ {db.name}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>

<style>
  .databases-panel {
    display: flex;
    flex-direction: column;
    padding: 0;
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    flex-shrink: 0;
  }

  .databases-panel__header {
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

  .databases-panel__header:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .databases-panel__chevron {
    font-size: 0.65rem;
    transition: transform 0.15s ease;
  }

  .databases-panel__chevron.expanded {
    transform: rotate(0deg);
  }

  .databases-panel__title {
    flex: 1;
  }

  .databases-panel__count-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 9px;
    background: var(--color-surface-tertiary, #f3f4f6);
    color: var(--color-text-secondary, #6b7280);
    font-size: 0.65rem;
    font-weight: 500;
    line-height: 1;
  }

  .databases-panel__body {
    padding: 0 0 8px;
  }

  .databases-panel__create-btn {
    display: block;
    width: calc(100% - 24px);
    margin: 0 12px 6px;
    padding: 4px 8px;
    border: 1px dashed var(--color-db-border, #d1d5db);
    border-radius: 4px;
    background: none;
    color: var(--color-interactive, #3b82f6);
    cursor: pointer;
    font-size: 0.75rem;
    text-align: center;
    transition: all 0.15s ease;
  }

  .databases-panel__create-btn:hover {
    border-color: var(--color-interactive, #3b82f6);
    background: var(--color-interactive-subtle, #eff6ff);
  }

  .databases-panel__list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .databases-panel__item {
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

  .databases-panel__item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .databases-panel__error,
  .databases-panel__loading,
  .databases-panel__empty {
    padding: 4px 12px;
    font-size: 0.75rem;
    color: var(--color-text-secondary, #6b7280);
  }

  .databases-panel__error {
    color: var(--color-danger, #dc2626);
  }
</style>