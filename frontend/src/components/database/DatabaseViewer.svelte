<script lang="ts">
  /**
   * DatabaseViewer — full database viewer component.
   * Renders a database's table (and eventually kanban) view.
   * Supports: inline cell editing, column headers, add row/column, row deletion.
   */
  import {
    getCurrentDatabase,
    getCurrentView,
    isLoading,
    getError,
    loadDatabase,
    addRow as storeAddRow,
    deleteRowById as storeDeleteRow,
    addColumn as storeAddColumn,
    deleteColumn as storeDeleteColumn,
    updateCell as storeUpdateCell,
    updateColumnOptions as storeUpdateColumnOptions,
    updateDatabaseName as storeUpdateName,
    setCurrentView,
    clearDatabase,
  } from '@stores/database.svelte';
  import type { ColumnType, ColumnDef, ColumnDefRequest } from '@app-types/index';
  import { defaultCellValue } from '@app-types/index';
  import CellEditorText from './CellEditorText.svelte';
  import CellEditorNumber from './CellEditorNumber.svelte';
  import CellEditorSelect from './CellEditorSelect.svelte';
  import CellEditorMultiSelect from './CellEditorMultiSelect.svelte';
  import CellEditorDate from './CellEditorDate.svelte';
  import CellEditorCheckbox from './CellEditorCheckbox.svelte';
  import CellEditorUrl from './CellEditorUrl.svelte';
  import CellEditorNoteLink from './CellEditorNoteLink.svelte';

  interface Props {
    databasePath: string;
  }

  let { databasePath }: Props = $props();

  // Reactive derived values from store
  const db = $derived(getCurrentDatabase());
  const schema = $derived(db?.schema ?? null);
  const rows = $derived(db?.rows ?? []);
  const view = $derived(getCurrentView());
  const loading = $derived(isLoading());
  const error = $derived(getError());

  // State for column add dropdown
  let showAddColumn = $state(false);
  let newColumnName = $state('');
  let newColumnType = $state<ColumnType>('text');
  let newColumnOptions = $state('');

  // State for context menu
  let contextMenuColumnId = $state<string | null>(null);
  let contextMenuX = $state(0);
  let contextMenuY = $state(0);
  // Whether the context menu is showing the options editor instead of the main menu
  let editingOptionsInMenu = $state(false);
  let editOptionsValue = $state('');

  // State for inline name editing
  let editingName = $state(false);
  let editNameValue = $state('');
  let nameJustSaved = $state(false);

  // State for row being deleted (confirmation)
  let confirmDeleteRowId = $state<string | null>(null);
  // State for column being deleted (confirmation)
  let confirmDeleteColumnId = $state<string | null>(null);

  function isSelectType(type: ColumnType): boolean {
    return type === 'select' || type === 'multi_select';
  }

  function columnById(columnId: string): ColumnDef | undefined {
    return schema?.columns.find(c => c.id === columnId);
  }

  const COLUMN_TYPES: { value: ColumnType; label: string }[] = [
    { value: 'text', label: 'Text' },
    { value: 'number', label: 'Number' },
    { value: 'select', label: 'Select' },
    { value: 'multi_select', label: 'Multi-select' },
    { value: 'date', label: 'Date' },
    { value: 'checkbox', label: 'Checkbox' },
    { value: 'url', label: 'URL' },
    { value: 'note_link', label: 'Note Link' },
  ];

  // Load database on mount / when databasePath changes.
  // Stale-data guard: if databasePath changes before load completes, discard the old response.
  let loadGeneration = 0;
  $effect(() => {
    const path = databasePath;
    if (!path) return;
    const thisGeneration = ++loadGeneration;
    loadDatabase(path).then(() => {
      // If a newer load has started, the response is stale — discard
      if (loadGeneration !== thisGeneration) return;
    });
  });

  // Clean up store state when the component unmounts so stale data doesn't persist
  $effect(() => {
    return () => {
      clearDatabase();
    };
  });

  function getCellValue(row: Record<string, unknown>, column: { id: string; type: ColumnType }): unknown {
    const value = row[column.id];
    if (value === null || value === undefined) {
      return defaultCellValue(column.type);
    }
    return value;
  }

  function handleCellSave(rowId: string, columnId: string, value: unknown): void {
    storeUpdateCell(databasePath, rowId, columnId, value);
  }

  async function handleAddRow(): Promise<void> {
    await storeAddRow(databasePath);
  }

  async function handleDeleteRow(rowId: string): Promise<void> {
    confirmDeleteRowId = null;
    await storeDeleteRow(databasePath, rowId);
  }

  async function handleAddColumn(): Promise<void> {
    if (!newColumnName.trim()) return;
    const colDef: ColumnDefRequest = {
      name: newColumnName.trim(),
      type: newColumnType,
    };
    if (isSelectType(newColumnType) && newColumnOptions.trim()) {
      colDef.options = newColumnOptions.split(',').map(o => o.trim()).filter(Boolean);
    }
    await storeAddColumn(databasePath, colDef);
    showAddColumn = false;
    newColumnName = '';
    newColumnType = 'text';
    newColumnOptions = '';
  }

  async function handleDeleteColumn(columnId: string): Promise<void> {
    confirmDeleteColumnId = null;
    await storeDeleteColumn(databasePath, columnId);
  }

  function handleContextMenu(event: MouseEvent, columnId: string): void {
    event.preventDefault();
    contextMenuColumnId = columnId;
    editingOptionsInMenu = false;
    // Clamp to viewport so the menu doesn't overflow the right/bottom edge
    const menuWidth = 200;
    const menuHeight = 160;
    let x = event.clientX;
    let y = event.clientY;
    if (x + menuWidth > window.innerWidth) {
      x = window.innerWidth - menuWidth - 4;
    }
    if (y + menuHeight > window.innerHeight) {
      y = window.innerHeight - menuHeight - 4;
    }
    contextMenuX = Math.max(0, x);
    contextMenuY = Math.max(0, y);
  }

  function closeContextMenu(): void {
    contextMenuColumnId = null;
    editingOptionsInMenu = false;
  }

  function handleOpenEditOptions(): void {
    const col = columnById(contextMenuColumnId ?? '');
    if (!col) return;
    editOptionsValue = (col.options ?? []).join(', ');
    editingOptionsInMenu = true;
  }

  async function handleSaveOptions(): Promise<void> {
    if (!contextMenuColumnId) return;
    const options = editOptionsValue.split(',').map(o => o.trim()).filter(Boolean);
    await storeUpdateColumnOptions(databasePath, contextMenuColumnId, options);
    closeContextMenu();
  }

  function handleSortAsc(): void {
    closeContextMenu();
  }

  function handleSortDesc(): void {
    closeContextMenu();
  }

  function handleStartEditName(): void {
    if (!schema) return;
    editingName = true;
    editNameValue = schema.name;
  }

  async function handleSaveName(): Promise<void> {
    if (!editingName || !editNameValue.trim()) return;
    editingName = false;
    nameJustSaved = true;
    await storeUpdateName(databasePath, editNameValue.trim());
    // Clear flag after a tick so the blur event that follows Enter has time to check it
    setTimeout(() => { nameJustSaved = false; }, 0);
  }

  function handleBlurSaveName(): void {
    if (nameJustSaved) {
      nameJustSaved = false;
      return;
    }
    handleSaveName();
  }

  function handleCancelEditName(): void {
    editingName = false;
  }

  function handleNameKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSaveName();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      handleCancelEditName();
    }
  }

  function handleAddColumnClick(event: MouseEvent): void {
    event.stopPropagation();
    showAddColumn = !showAddColumn;
  }

  function handleAddColumnDropdownClick(event: MouseEvent): void {
    event.stopPropagation();
  }

  function handleContextMenuClick(event: MouseEvent): void {
    event.stopPropagation();
  }

  // Close add column dropdown and context menu on outside click
  $effect(() => {
    function handleClickOutside(): void {
      showAddColumn = false;
      contextMenuColumnId = null;
    }
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  });
</script>

<div class="database-viewer">
  {#if loading}
    <div class="db-loading">
      <div class="db-spinner"></div>
      <span>Loading database…</span>
    </div>
  {:else if error}
    <div class="db-error">
      <h3>Error</h3>
      <p>{error}</p>
    </div>
  {:else if db && schema}
    <!-- Header -->
    <div class="db-header">
      <div class="db-header-left">
        {#if editingName}
          <input
            class="db-name-input db-name-input--editing"
            type="text"
            bind:value={editNameValue}
            onkeydown={handleNameKeydown}
            onblur={handleBlurSaveName}
          />
        {:else}
          <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
          <h2 class="db-name" onclick={handleStartEditName} title="Click to rename">
            {schema.name}
          </h2>
        {/if}
      </div>
      <div class="db-header-right">
        <div class="db-view-switcher">
          <button
            class="db-view-tab"
            class:db-view-tab--active={view === 'table'}
            onclick={() => setCurrentView('table')}
          >
            Table
          </button>
          <button
            class="db-view-tab"
            class:db-view-tab--active={view === 'kanban'}
            onclick={() => setCurrentView('kanban')}
            disabled
            title="Coming soon"
          >
            Kanban
          </button>
        </div>
        <button class="db-btn db-btn--add-row" onclick={handleAddRow}>
          + New Row
        </button>
      </div>
    </div>

    <!-- Table View -->
    {#if view === 'table'}
      <div class="db-table-container">
        <table class="db-table">
          <thead>
            <tr>
              {#each schema.columns as column}
                <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
                <th
                  class="db-th"
                  oncontextmenu={(e) => handleContextMenu(e, column.id)}
                >
                  {column.name}
                  <span class="db-th-type">{column.type === 'multi_select' ? 'multi-select' : column.type}</span>
                </th>
              {/each}
              <th class="db-th db-th--actions">
                <div class="db-add-column-wrapper">
                  <button
                    class="db-btn db-btn--small"
                    onclick={handleAddColumnClick}
                    title="Add column"
                  >
                    +
                  </button>
                  {#if showAddColumn}
                    <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
                    <div class="db-add-column-dropdown" onclick={handleAddColumnDropdownClick}>
                      <div class="db-add-column-form">
                        <input
                          class="modal-input db-add-column-name"
                          type="text"
                          placeholder="Column name"
                          bind:value={newColumnName}
                          onkeydown={(e) => e.key === 'Enter' && handleAddColumn()}
                        />
                        <select class="modal-input db-add-column-type" bind:value={newColumnType}>
                          {#each COLUMN_TYPES as ct}
                            <option value={ct.value}>{ct.label}</option>
                          {/each}
                        </select>
                        {#if isSelectType(newColumnType)}
                          <input
                            class="modal-input db-add-column-options"
                            type="text"
                            placeholder="Options: Todo, Done, ..."
                            bind:value={newColumnOptions}
                            onkeydown={(e) => e.key === 'Enter' && handleAddColumn()}
                          />
                        {/if}
                        <button class="btn-confirm db-add-column-confirm" onclick={handleAddColumn}>
                          Add
                        </button>
                      </div>
                    </div>
                  {/if}
                </div>
              </th>
              <th class="db-th db-th--row-actions"></th>
            </tr>
          </thead>
          <tbody>
            {#if rows.length === 0}
              <tr>
                <td
                  class="db-td db-td--empty"
                  colspan={schema.columns.length + 2}
                >
                  No data yet. Add a row to get started.
                </td>
              </tr>
            {:else}
              {#each rows as row (row.id)}
                <tr class="db-row">
                  {#each schema.columns as column}
                    <td class="db-td">
                      {#if column.type === 'text'}
                        <CellEditorText
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'number'}
                        <CellEditorNumber
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: number) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'select'}
                        <CellEditorSelect
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'multi_select'}
                        <CellEditorMultiSelect
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string[]) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'date'}
                        <CellEditorDate
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'checkbox'}
                        <CellEditorCheckbox
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: boolean) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'url'}
                        <CellEditorUrl
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else if column.type === 'note_link'}
                        <CellEditorNoteLink
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string) => handleCellSave(row.id, column.id, val)}
                        />
                      {:else}
                        <CellEditorText
                          value={getCellValue(row.fields, column)}
                          {column}
                          onSave={(val: string) => handleCellSave(row.id, column.id, val)}
                        />
                      {/if}
                    </td>
                  {/each}
                  <td class="db-td db-td--actions"></td>
                  <td class="db-td db-td--row-actions">
                    {#if confirmDeleteRowId === row.id}
                      <div class="db-confirm-delete">
                        <span>Delete?</span>
                        <button
                          class="db-btn db-btn--danger db-btn--small"
                          onclick={() => handleDeleteRow(row.id)}
                        >
                          Yes
                        </button>
                        <button
                          class="db-btn db-btn--small"
                          onclick={() => confirmDeleteRowId = null}
                        >
                          No
                        </button>
                      </div>
                    {:else}
                      <button
                        class="db-btn db-btn--icon"
                        onclick={() => confirmDeleteRowId = row.id}
                        title="Delete row"
                      >
                        🗑️
                      </button>
                    {/if}
                  </td>
                </tr>
              {/each}
            {/if}
          </tbody>
        </table>
      </div>
    {:else}
      <div class="db-kanban-placeholder">
        <p>Kanban view coming soon!</p>
        <button class="btn-confirm" onclick={() => setCurrentView('table')}>
          Switch to Table View
        </button>
      </div>
    {/if}

    <!-- Context menu for column headers -->
    {#if contextMenuColumnId}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
        class="db-context-menu"
        style="left: {contextMenuX}px; top: {contextMenuY}px;"
        onclick={handleContextMenuClick}
      >
        {#if editingOptionsInMenu}
          <div class="db-options-editor">
            <label class="db-options-label">Options (comma-separated)</label>
            <!-- svelte-ignore a11y_autofocus -->
            <input
              class="modal-input db-options-input"
              type="text"
              bind:value={editOptionsValue}
              placeholder="Todo, In Progress, Done"
              autofocus
              onkeydown={(e) => { if (e.key === 'Enter') handleSaveOptions(); else if (e.key === 'Escape') closeContextMenu(); }}
            />
            <div class="db-options-actions">
              <button class="btn-confirm db-options-save" onclick={handleSaveOptions}>Save</button>
              <button class="db-btn db-btn--small" onclick={closeContextMenu}>Cancel</button>
            </div>
          </div>
        {:else}
          <button class="dropdown-item" onclick={handleSortAsc}>Sort Ascending</button>
          <button class="dropdown-item" onclick={handleSortDesc}>Sort Descending</button>
          {#if isSelectType(columnById(contextMenuColumnId)?.type ?? 'text')}
            <div class="menu-separator"></div>
            <button class="dropdown-item" onclick={handleOpenEditOptions}>Edit Options…</button>
          {/if}
          <div class="menu-separator"></div>
          {#if confirmDeleteColumnId === contextMenuColumnId}
            <button class="dropdown-item dropdown-item--danger" onclick={() => handleDeleteColumn(contextMenuColumnId ?? '')}>
              Confirm Delete
            </button>
            <button class="dropdown-item" onclick={() => confirmDeleteColumnId = null}>Cancel</button>
          {:else}
            <button class="dropdown-item dropdown-item--danger" onclick={() => confirmDeleteColumnId = contextMenuColumnId}>
              Delete Column
            </button>
          {/if}
        {/if}
      </div>
      <div class="click-overlay" onclick={closeContextMenu}></div>
    {/if}
  {:else}
    <div class="db-empty">
      <p>Select a database to view</p>
    </div>
  {/if}
</div>

<style>
  .database-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  /* Header */
  .db-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 16px;
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    background: var(--color-surface-secondary, #f9fafb);
    flex-shrink: 0;
    gap: 12px;
    flex-wrap: wrap;
  }

  .db-header-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .db-header-right {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .db-name {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--color-db-header-text, #111827);
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 4px;
    transition: background 0.15s ease;
  }

  .db-name:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .db-name-input {
    font-size: 1.2rem;
    font-weight: 600;
    padding: 2px 6px;
    border: 1px solid var(--color-border-focus, #3b82f6);
    border-radius: 4px;
    color: var(--color-db-header-text, #111827);
    background: var(--color-db-name-input-bg, transparent);
    outline: none;
    min-width: 100px;
  }

  /* View switcher */
  .db-view-switcher {
    display: flex;
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: 6px;
    overflow: hidden;
  }

  .db-view-tab {
    padding: 4px 12px;
    font-size: 13px;
    border: none;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-secondary, #6b7280);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .db-view-tab--active {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
  }

  .db-view-tab:hover:not(.db-view-tab--active):not(:disabled) {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .db-view-tab:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .db-view-tab + .db-view-tab {
    border-left: 1px solid var(--color-db-border, #d1d5db);
  }

  /* Buttons */
  .db-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 12px;
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: 6px;
    background: var(--color-db-add-btn-bg, #eff6ff);
    color: var(--color-db-add-btn-text, #3b82f6);
    font-size: 13px;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }

  .db-btn:hover {
    background: var(--color-db-add-btn-hover, #dbeafe);
  }

  .db-btn--small {
    padding: 2px 6px;
    font-size: 12px;
  }

  .db-btn--danger {
    color: var(--color-danger-bright, #ef4444);
    border-color: var(--color-border-danger, #fca5a5);
  }

  .db-btn--icon {
    padding: 2px 4px;
    border: none;
    background: transparent;
    font-size: 13px;
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  .db-row:hover .db-btn--icon {
    opacity: 1;
  }

  /* Table */
  .db-table-container {
    flex: 1;
    overflow: auto;
    padding: 0;
  }

  .db-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .db-th {
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-db-header-text, #111827);
    background: var(--color-db-header-bg, #f3f4f6);
    border-bottom: 2px solid var(--color-db-border, #d1d5db);
    border-right: 1px solid var(--color-db-border, #d1d5db);
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: none;
  }

  .db-th:last-child {
    border-right: none;
  }

  .db-th-type {
    font-weight: 400;
    font-size: 10px;
    text-transform: none;
    letter-spacing: 0;
    color: var(--color-text-tertiary, #9ca3af);
    margin-left: 4px;
  }

  .db-th--actions {
    width: 30px;
    min-width: 30px;
    padding: 4px 6px;
    text-align: center;
  }

  .db-th--row-actions {
    width: 60px;
    min-width: 60px;
  }

  .db-td {
    padding: 4px 8px;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    border-right: 1px solid var(--color-db-border, #d1d5db);
    min-height: 28px;
    vertical-align: top;
    overflow: hidden;
  }

  .db-td:last-child {
    border-right: none;
  }

  .db-td--empty {
    text-align: center;
    color: var(--color-db-empty-text, #9ca3af);
    font-style: italic;
    padding: 24px 12px;
  }

  .db-td--actions {
    padding: 2px;
  }

  .db-td--row-actions {
    padding: 2px 4px;
    text-align: center;
  }

  .db-row:hover .db-td {
    background: var(--color-db-cell-hover, rgba(0, 0, 0, 0.04));
  }

  /* Add column dropdown */
  .db-add-column-wrapper {
    position: relative;
  }

  .db-add-column-dropdown {
    position: absolute;
    right: 0;
    top: 100%;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #dddddd);
    border-radius: 6px;
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 8px;
    z-index: 1000;
    min-width: 220px;
  }

  .db-add-column-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .db-add-column-name {
    font-size: 13px;
  }

  .db-add-column-type {
    font-size: 13px;
  }

  .db-add-column-options {
    font-size: 13px;
  }

  .db-add-column-confirm {
    font-size: 13px;
    padding: 4px 12px;
  }

  /* Options editor inside context menu */
  .db-options-editor {
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 220px;
  }

  .db-options-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .db-options-input {
    font-size: 13px;
    width: 100%;
    box-sizing: border-box;
  }

  .db-options-actions {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
  }

  .db-options-save {
    font-size: 13px;
    padding: 3px 10px;
  }

  /* Context menu */
  .db-context-menu {
    position: fixed;
    z-index: 1001;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #dddddd);
    border-radius: 6px;
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 160px;
  }

  .dropdown-item--danger {
    color: var(--color-danger-bright, #ef4444) !important;
  }

  /* Confirm delete row */
  .db-confirm-delete {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--color-danger-bright, #ef4444);
  }

  /* Loading */
  .db-loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-tertiary, #9ca3af);
    gap: 1rem;
  }

  .db-spinner {
    width: 2rem;
    height: 2rem;
    border: 3px solid var(--color-spinner-border, #e5e7eb);
    border-top-color: var(--color-spinner-active, #3b82f6);
    border-radius: 50%;
    animation: db-spin 0.8s linear infinite;
  }

  @keyframes db-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .db-spinner {
      animation: none;
      border-top-color: var(--color-spinner-active, #3b82f6);
    }
  }

  /* Error */
  .db-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-danger-bright, #ef4444);
    text-align: center;
  }

  .db-error h3 {
    margin: 0 0 0.5rem;
  }

  .db-error p {
    margin: 0;
    color: var(--color-text-secondary, #6b7280);
  }

  /* Empty state */
  .db-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-db-empty-text, #9ca3af);
  }

  /* Kanban placeholder */
  .db-kanban-placeholder {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: 12px;
    color: var(--color-text-tertiary, #9ca3af);
  }
</style>