<script lang="ts">
  /**
   * DatabaseViewer — full database viewer component.
   * Renders a database's table or kanban view.
   * Supports: inline cell editing, column headers, add row/column, row deletion,
   * sorting, filtering, kanban view, column management modal.
   */
  import {
    getCurrentSchema,
    getCurrentData,
    getCurrentView,
    isLoading,
    getError,
    loadDatabase,
    addRow as storeAddRow,
    deleteRows as storeDeleteRows,
    addColumn as storeAddColumn,
    deleteColumn as storeDeleteColumn,
    updateColumn as storeUpdateColumn,
    reorderColumns as storeReorderColumns,
    setCountsAsTasks,
    updateCell as storeUpdateCell,
    updateDatabaseName as storeUpdateName,
    setCurrentView,
    clearDatabase,
  } from '@stores/database.svelte';
  import type { ColumnType, ColumnDefRequest } from '@app-types/index';
  import KanbanView from './KanbanView.svelte';
  import ColumnEditor from './ColumnEditor.svelte';
  import DatabaseToolbar from './DatabaseToolbar.svelte';
  import DatabaseFilterChips from './DatabaseFilterChips.svelte';
  import DatabaseTableView from './DatabaseTableView.svelte';
  import DatabaseColumnContextMenu from './DatabaseColumnContextMenu.svelte';
  import DatabaseAddColumnDropdown from './DatabaseAddColumnDropdown.svelte';
  import {
    buildDisplayRows,
    removeFilter as removeFilterFromList,
    removeFilterOption as removeFilterOptionFromList,
    type ActiveFilter,
  } from '@hooks/useDatabaseSortFilter';

  import { isNotebookLayout } from '@stores/layout.svelte';
  import { getOpenRow, openBeside } from '@stores/notebook.svelte';

  interface Props {
    databaseId: string;
  }

  let { databaseId }: Props = $props();

  // Reactive derived values from store
  const schema = $derived(getCurrentSchema());
  const data = $derived(getCurrentData());
  const view = $derived(getCurrentView());
  const loading = $derived(isLoading());
  const error = $derived(getError());

  // State for column add dropdown
  let showAddColumn = $state(false);
  let addColumnX = $state(0);
  let addColumnY = $state(0);
  let newColumnName = $state('');
  let newColumnType = $state<ColumnType>('text');

  // State for context menu
  let contextMenuColumnId = $state<string | null>(null);
  let contextMenuX = $state(0);
  let contextMenuY = $state(0);

  // State for inline name editing
  let editingName = $state(false);
  let editNameValue = $state('');
  let nameJustSaved = $state(false);

  // State for column being deleted (confirmation)
  let confirmDeleteColumnId = $state<string | null>(null);

  // State for column editor modal
  let showColumnEditor = $state(false);

  // --- Sorting state ---
  let sortColumnId = $state<string | null>(null);
  let sortDirection = $state<'asc' | 'desc' | null>(null);

  // --- Filtering state ---
  // The ActiveFilter type + per-type filter predicates moved into the
  // useDatabaseSortFilter hook. We just hold the list here.
  let activeFilters = $state<ActiveFilter[]>([]);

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

  // Load database on mount / when databaseId changes.
  // Stale-data guard: if databaseId changes before load completes, discard the old response.
  let loadGeneration = 0;
  $effect(() => {
    const id = databaseId;
    if (!id) return;
    const thisGeneration = ++loadGeneration;
    loadDatabase(id).then(() => {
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

  // Computed: sorted + filtered rows. The pipeline lives in
  // useDatabaseSortFilter — this is the thin reactive wrapper.
  const displayRows = $derived(() =>
    buildDisplayRows(schema, data, sortColumnId, sortDirection, activeFilters),
  );

  function handleCellSave(rowId: string, columnId: string, value: unknown): void {
    if (!schema) return;
    storeUpdateCell(schema.id, rowId, columnId, value);
  }

  async function handleAddRow(): Promise<void> {
    if (!schema) return;
    const id = await storeAddRow(schema.id);
    if (id) openRow?.(id);
  }

  /** In the Notebook layout a row opens on the left page. */
  const openRow = $derived(isNotebookLayout() ? (id: string) => openBeside({ show: 'row', id }) : undefined);

  function handleDeleteRows(rowIds: string[]): void {
    if (schema) void storeDeleteRows(schema.id, rowIds);
  }

  async function handleAddColumn(): Promise<void> {
    if (!schema || !newColumnName.trim()) return;
    const colDef: ColumnDefRequest = {
      name: newColumnName.trim(),
      type: newColumnType,
    };
    await storeAddColumn(schema.id, colDef);
    showAddColumn = false;
    newColumnName = '';
    newColumnType = 'text';
  }

  async function handleDeleteColumn(columnId: string): Promise<void> {
    if (!schema) return;
    confirmDeleteColumnId = null;
    await storeDeleteColumn(schema.id, columnId);
  }

  function handleContextMenu(event: MouseEvent, columnId: string): void {
    event.preventDefault();
    contextMenuColumnId = columnId;
    // Clamp to viewport so the menu doesn't overflow the right/bottom edge
    const menuWidth = 180; // min-width from CSS (wider now for filter items)
    const menuHeight = 200; // approximate height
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
  }

  // --- Sorting handlers ---
  function handleSortAsc(): void {
    if (contextMenuColumnId) {
      sortColumnId = contextMenuColumnId;
      sortDirection = 'asc';
    }
    closeContextMenu();
  }

  function handleSortDesc(): void {
    if (contextMenuColumnId) {
      sortColumnId = contextMenuColumnId;
      sortDirection = 'desc';
    }
    closeContextMenu();
  }

  function handleRemoveSort(): void {
    sortColumnId = null;
    sortDirection = null;
    closeContextMenu();
  }

  // --- Filter handlers ---
  function handleFilterContains(): void {
    if (!contextMenuColumnId || !schema) return;
    const col = schema.columns.find(c => c.id === contextMenuColumnId);
    if (!col) return;

    const input = prompt(`Filter "${col.name}" contains:`);
    if (input === null) return;
    activeFilters = [...activeFilters, {
      columnId: col.id,
      columnName: col.name,
      operator: 'contains',
      value: input,
    }];
    closeContextMenu();
  }

  function handleFilterSelectOptions(): void {
    if (!contextMenuColumnId || !schema) return;
    const col = schema.columns.find(c => c.id === contextMenuColumnId);
    if (!col || !col.options) return;

    // Toggle-style: add a filter showing only rows matching checked options
    // For simplicity, start with all options selected
    activeFilters = [...activeFilters, {
      columnId: col.id,
      columnName: col.name,
      operator: 'in',
      value: [...col.options],
    }];
    closeContextMenu();
  }

  function handleFilterCheckbox(type: 'checked' | 'unchecked' | 'all'): void {
    if (!contextMenuColumnId || !schema) return;
    const col = schema.columns.find(c => c.id === contextMenuColumnId);
    if (!col) return;

    if (type === 'all') {
      // Remove any checkbox filter for this column
      activeFilters = activeFilters.filter(f => f.columnId !== col.id);
    } else {
      activeFilters = [...activeFilters, {
        columnId: col.id,
        columnName: col.name,
        operator: type,
        value: type === 'checked',
      }];
    }
    closeContextMenu();
  }

  function handleFilterNumber(operator: 'eq' | 'gt' | 'lt'): void {
    if (!contextMenuColumnId || !schema) return;
    const col = schema.columns.find(c => c.id === contextMenuColumnId);
    if (!col) return;

    const opLabel = operator === 'eq' ? 'equal to' : operator === 'gt' ? 'greater than' : 'less than';
    const input = prompt(`Filter "${col.name}" ${opLabel}:`);
    if (input === null) return;
    const num = parseFloat(input);
    if (isNaN(num)) return;

    activeFilters = [...activeFilters, {
      columnId: col.id,
      columnName: col.name,
      operator,
      value: num,
    }];
    closeContextMenu();
  }

  function removeFilter(columnId: string): void {
    activeFilters = removeFilterFromList(activeFilters, columnId);
  }

  function removeFilterOption(columnId: string, option: string): void {
    activeFilters = removeFilterOptionFromList(activeFilters, columnId, option);
  }

  // --- Column header click for sorting ---
  function handleColumnHeaderClick(columnId: string): void {
    if (sortColumnId === columnId) {
      // Cycle: asc → desc → no sort
      if (sortDirection === 'asc') {
        sortDirection = 'desc';
      } else if (sortDirection === 'desc') {
        sortColumnId = null;
        sortDirection = null;
      }
    } else {
      sortColumnId = columnId;
      sortDirection = 'asc';
    }
  }

  // --- Name editing ---
  function handleStartEditName(): void {
    if (!schema) return;
    editingName = true;
    editNameValue = schema.name;
  }

  async function handleSaveName(): Promise<void> {
    if (!editingName || !schema || !editNameValue.trim()) return;
    editingName = false;
    nameJustSaved = true;
    await storeUpdateName(schema.id, editNameValue.trim());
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
    if (!showAddColumn) {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      addColumnX = rect.right;
      addColumnY = rect.bottom;
    }
    showAddColumn = !showAddColumn;
  }

  // (handleAddColumnDropdownClick / handleContextMenuClick — the
  // stopPropagation wrappers — moved into the respective subcomponents
  // alongside the popups themselves.)

  // --- Column editor handlers ---
  function handleOpenColumnEditor(): void {
    showColumnEditor = true;
  }

  function handleCloseColumnEditor(): void {
    showColumnEditor = false;
  }

  async function handleColumnEditorAdd(name: string, type: ColumnType, options?: string[]): Promise<void> {
    if (!schema) return;
    const colDef: ColumnDefRequest = { name, type };
    if (options) { colDef.options = options; }
    await storeAddColumn(schema.id, colDef);
  }

  async function handleColumnEditorRename(columnId: string, newName: string): Promise<void> {
    if (!schema) return;
    await storeUpdateColumn(schema.id, columnId, { name: newName });
  }

  async function handleColumnEditorDelete(columnId: string): Promise<void> {
    if (!schema) return;
    await storeDeleteColumn(schema.id, columnId);
  }

  async function handleColumnEditorReorder(columnIds: string[]): Promise<void> {
    if (!schema) return;
    await storeReorderColumns(schema.id, columnIds);
  }

  async function handleColumnEditorUpdateOptions(columnId: string, options: string[]): Promise<void> {
    if (!schema) return;
    await storeUpdateColumn(schema.id, columnId, { options });
  }

  async function handleSetTasks(on: boolean): Promise<void> {
    if (!schema) return;
    await setCountsAsTasks(schema.id, on);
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

  // Get the column being right-clicked (for context menu)
  const contextMenuColumn = $derived(() => {
    if (!contextMenuColumnId || !schema) return null;
    return schema.columns.find(c => c.id === contextMenuColumnId) ?? null;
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
  {:else if schema && data}
    <DatabaseToolbar
      name={schema.name}
      {view}
      bind:editingName
      bind:editNameValue
      onStartEditName={handleStartEditName}
      onBlurSaveName={handleBlurSaveName}
      onNameKeydown={handleNameKeydown}
      onSetView={setCurrentView}
      onOpenColumnEditor={handleOpenColumnEditor}
      onAddRow={handleAddRow}
    />

    <DatabaseFilterChips
      filters={activeFilters}
      onRemoveFilter={removeFilter}
      onRemoveFilterOption={removeFilterOption}
    />

    {#if view === 'table'}
      <DatabaseTableView
        columns={schema.columns}
        rows={displayRows()}
        hasActiveFilters={activeFilters.length > 0}
        {sortColumnId}
        {sortDirection}
        onColumnHeaderClick={handleColumnHeaderClick}
        onContextMenu={handleContextMenu}
        onAddColumnClick={handleAddColumnClick}
        onCellSave={handleCellSave}
        onDeleteRows={handleDeleteRows}
        onOpenRow={openRow}
        openRowId={getOpenRow()}
      />
    {:else}
      <KanbanView
        dbId={schema.id}
        columns={schema.columns}
        rows={data}
        onOpenRow={openRow}
        openRowId={getOpenRow()}
      />
    {/if}

    {#if showAddColumn}
      <DatabaseAddColumnDropdown
        anchorX={window.innerWidth - addColumnX}
        anchorY={addColumnY}
        bind:name={newColumnName}
        bind:type={newColumnType}
        columnTypes={COLUMN_TYPES}
        onAdd={handleAddColumn}
        onClose={() => { showAddColumn = false; }}
      />
    {/if}

    <DatabaseColumnContextMenu
      column={contextMenuColumn()}
      x={contextMenuX}
      y={contextMenuY}
      isSorted={sortColumnId === contextMenuColumnId}
      bind:confirmDeleteColumnId
      onFilterSelectOptions={handleFilterSelectOptions}
      onFilterNumber={handleFilterNumber}
      onFilterContains={handleFilterContains}
      onFilterCheckbox={handleFilterCheckbox}
      onSortAsc={handleSortAsc}
      onSortDesc={handleSortDesc}
      onRemoveSort={handleRemoveSort}
      onOpenColumnEditor={handleOpenColumnEditor}
      onDeleteColumn={handleDeleteColumn}
      onClose={closeContextMenu}
    />

    <!-- Column Editor Modal -->
    {#if schema}
      <ColumnEditor
        isOpen={showColumnEditor}
        onClose={handleCloseColumnEditor}
        columns={schema.columns}
        onAddColumn={handleColumnEditorAdd}
        onRenameColumn={handleColumnEditorRename}
        onDeleteColumn={handleColumnEditorDelete}
        onReorderColumns={handleColumnEditorReorder}
        onUpdateColumnOptions={handleColumnEditorUpdateOptions}
        tasks={schema.tasks !== false}
        onSetTasks={handleSetTasks}
      />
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

  /* Toolbar / filter-chip / table / add-column / context-menu styles
     all moved into their respective subcomponents. What remains is
     just the outer shell (database-viewer, loading, error, empty). */

  /* Loading */
  .db-loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-tertiary);
    gap: 1rem;
  }

  .db-spinner {
    width: 2rem;
    height: 2rem;
    border: 3px solid var(--color-spinner-border);
    border-top-color: var(--color-spinner-active);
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
      border-top-color: var(--color-spinner-active);
    }
  }

  /* Error */
  .db-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-danger-bright);
    text-align: center;
  }

  .db-error h3 {
    margin: 0 0 0.5rem;
  }

  .db-error p {
    margin: 0;
    color: var(--color-text-secondary);
  }

  /* Empty state */
  .db-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-db-empty-text);
  }
</style>