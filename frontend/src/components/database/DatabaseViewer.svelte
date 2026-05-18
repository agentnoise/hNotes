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
    deleteRowById as storeDeleteRow,
    addColumn as storeAddColumn,
    deleteColumn as storeDeleteColumn,
    updateColumn as storeUpdateColumn,
    updateCell as storeUpdateCell,
    updateDatabaseName as storeUpdateName,
    setCurrentView,
    clearDatabase,
  } from '@stores/database.svelte';
  import type { ColumnType, ColumnDefRequest } from '@app-types/index';
  import { defaultCellValue } from '@app-types/index';
  import CellEditorText from './CellEditorText.svelte';
  import CellEditorNumber from './CellEditorNumber.svelte';
  import CellEditorSelect from './CellEditorSelect.svelte';
  import CellEditorMultiSelect from './CellEditorMultiSelect.svelte';
  import CellEditorDate from './CellEditorDate.svelte';
  import CellEditorCheckbox from './CellEditorCheckbox.svelte';
  import CellEditorUrl from './CellEditorUrl.svelte';
  import CellEditorNoteLink from './CellEditorNoteLink.svelte';
  import KanbanView from './KanbanView.svelte';
  import ColumnEditor from './ColumnEditor.svelte';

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

  // State for row being deleted (confirmation)
  let confirmDeleteRowId = $state<string | null>(null);
  // State for column being deleted (confirmation)
  let confirmDeleteColumnId = $state<string | null>(null);

  // State for column editor modal
  let showColumnEditor = $state(false);

  // --- Sorting state ---
  let sortColumnId = $state<string | null>(null);
  let sortDirection = $state<'asc' | 'desc' | null>(null);

  // --- Filtering state ---
  type FilterValue = string | string[] | boolean | number | null;
  interface ActiveFilter {
    columnId: string;
    columnName: string;
    operator: string;
    value: FilterValue;
  }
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

  // --- Computed: sorted and filtered rows ---
  const displayRows = $derived(() => {
    if (!schema || !data) return [];

    let rows = [...data];

    // Apply filters
    for (const filter of activeFilters) {
      const col = schema.columns.find(c => c.id === filter.columnId);
      if (!col) continue;

      rows = rows.filter(row => {
        const rawVal = row.fields[col.id];
        const val = rawVal === null || rawVal === undefined ? defaultCellValue(col.type) : rawVal;

        switch (col.type) {
          case 'text':
          case 'url':
          case 'note_link': {
            // "contains" filter
            const str = String(val).toLowerCase();
            const filterStr = String(filter.value).toLowerCase();
            return str.includes(filterStr);
          }
          case 'select': {
            // multiselect: checked options
            const filterArr = filter.value as string[];
            if (!filterArr || filterArr.length === 0) return true;
            return filterArr.includes(String(val));
          }
          case 'multi_select': {
            const filterArr = filter.value as string[];
            if (!filterArr || filterArr.length === 0) return true;
            const arr = Array.isArray(val) ? val : [];
            return (arr as string[]).some(v => filterArr.includes(v));
          }
          case 'checkbox': {
            if (filter.value === true) return !!val;
            if (filter.value === false) return !val;
            return true;
          }
          case 'number': {
            const num = typeof val === 'number' ? val : NaN;
            const filterNum = typeof filter.value === 'number' ? filter.value as number : NaN;
            if (isNaN(num) || isNaN(filterNum)) return true;
            if (filter.operator === 'eq') return num === filterNum;
            if (filter.operator === 'gt') return num > filterNum;
            if (filter.operator === 'lt') return num < filterNum;
            return true;
          }
          case 'date': {
            const str = String(val).toLowerCase();
            const filterStr = String(filter.value).toLowerCase();
            return str.includes(filterStr);
          }
          default:
            return true;
        }
      });
    }

    // Apply sorting
    if (sortColumnId && sortDirection) {
      const col = schema.columns.find(c => c.id === sortColumnId);
      if (col) {
        rows.sort((a, b) => {
          const aVal = a.fields[col.id];
          const bVal = b.fields[col.id];
          const aDefault = aVal === null || aVal === undefined ? defaultCellValue(col.type) : aVal;
          const bDefault = bVal === null || bVal === undefined ? defaultCellValue(col.type) : bVal;

          let comparison = 0;
          if (typeof aDefault === 'string' && typeof bDefault === 'string') {
            comparison = aDefault.localeCompare(bDefault);
          } else if (typeof aDefault === 'number' && typeof bDefault === 'number') {
            comparison = aDefault - bDefault;
          } else if (typeof aDefault === 'boolean' && typeof bDefault === 'boolean') {
            comparison = Number(aDefault) - Number(bDefault);
          } else {
            // Fallback: convert to string
            comparison = String(aDefault).localeCompare(String(bDefault));
          }

          return sortDirection === 'asc' ? comparison : -comparison;
        });
      }
    }

    return rows;
  });

  function getCellValue(row: Record<string, unknown>, column: { id: string; type: ColumnType }): unknown {
    const value = row[column.id];
    if (value === null || value === undefined) {
      return defaultCellValue(column.type);
    }
    return value;
  }

  function handleCellSave(rowId: string, columnId: string, value: unknown): void {
    if (!schema) return;
    storeUpdateCell(schema.id, rowId, columnId, value);
  }

  async function handleAddRow(): Promise<void> {
    if (!schema) return;
    await storeAddRow(schema.id);
  }

  async function handleDeleteRow(rowId: string): Promise<void> {
    if (!schema) return;
    confirmDeleteRowId = null;
    await storeDeleteRow(schema.id, rowId);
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
    activeFilters = activeFilters.filter(f => f.columnId !== columnId);
  }

  /** Remove a specific option from a select/multi-select filter */
  function removeFilterOption(columnId: string, option: string): void {
    activeFilters = activeFilters.map(f => {
      if (f.columnId === columnId && Array.isArray(f.value)) {
        const newVal = (f.value as string[]).filter(v => v !== option);
        if (newVal.length === 0) return null;
        return { ...f, value: newVal };
      }
      return f;
    }).filter((f): f is ActiveFilter => f !== null);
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

  function handleAddColumnDropdownClick(event: MouseEvent): void {
    event.stopPropagation();
  }

  function handleContextMenuClick(event: MouseEvent): void {
    event.stopPropagation();
  }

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
    const { updateDatabase } = await import('@api/client');
    await updateDatabase(schema.id, { reorder_columns: columnIds });
    // Reload to get updated schema
    await loadDatabase(schema.id);
  }

  async function handleColumnEditorUpdateOptions(columnId: string, options: string[]): Promise<void> {
    if (!schema) return;
    await storeUpdateColumn(schema.id, columnId, { options });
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

  // Get the sort indicator for a column
  function getSortIndicator(columnId: string): string {
    if (sortColumnId !== columnId || !sortDirection) return '';
    return sortDirection === 'asc' ? ' ▲' : ' ▼';
  }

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
          >
            Kanban
          </button>
        </div>
        <button class="db-btn db-btn--small" onclick={handleOpenColumnEditor} title="Manage columns">
          ⚙️ Columns
        </button>
        <button class="db-btn db-btn--add-row" onclick={handleAddRow}>
          + New Row
        </button>
      </div>
    </div>

    <!-- Active filters bar -->
    {#if activeFilters.length > 0}
      <div class="db-filters-bar">
        {#each activeFilters as filter (filter.columnId)}
          <span class="db-filter-chip">
            <span class="db-filter-chip-label">{filter.columnName}:</span>
            {#if Array.isArray(filter.value)}
              {#each filter.value as opt (opt)}
                <span class="db-filter-chip-option">
                  {opt}
                  <button class="db-filter-chip-remove" onclick={() => removeFilterOption(filter.columnId, opt)}>✕</button>
                </span>
              {/each}
            {:else if typeof filter.value === 'boolean'}
              {filter.value ? 'Checked' : 'Unchecked'}
            {:else if typeof filter.value === 'number'}
              {filter.operator === 'eq' ? '=' : filter.operator === 'gt' ? '>' : '<'} {filter.value}
            {:else}
              contains "{filter.value}"
            {/if}
            <button class="db-filter-chip-remove" onclick={() => removeFilter(filter.columnId)}>✕</button>
          </span>
        {/each}
      </div>
    {/if}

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
                  class:db-th--sorted={sortColumnId === column.id}
                  onclick={() => handleColumnHeaderClick(column.id)}
                  oncontextmenu={(e) => handleContextMenu(e, column.id)}
                >
                  {column.name}{getSortIndicator(column.id)}
                  <span class="db-th-type">{column.type === 'multi_select' ? 'multi-select' : column.type}</span>
                </th>
              {/each}
              <th class="db-th db-th--actions">
                <button class="db-btn db-btn--small" onclick={handleAddColumnClick} title="Add column">
                  +
                </button>
              </th>
              <th class="db-th db-th--row-actions"></th>
            </tr>
          </thead>
          <tbody>
            {#if displayRows().length === 0}
              <tr>
                <td
                  class="db-td db-td--empty"
                  colspan={schema.columns.length + 2}
                >
                  {activeFilters.length > 0 ? 'No rows match the current filters.' : 'No data yet. Add a row to get started.'}
                </td>
              </tr>
            {:else}
              {#each displayRows() as row (row.id)}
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
      <!-- Kanban View -->
      <KanbanView
        dbId={schema.id}
        columns={schema.columns}
        rows={data}
      />
    {/if}

    <!-- Add column dropdown (fixed positioning to escape overflow containers) -->
    {#if showAddColumn}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
        class="db-add-column-dropdown"
        style="right: {window.innerWidth - addColumnX}px; top: {addColumnY}px;"
        onclick={handleAddColumnDropdownClick}
      >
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
          <button class="btn-confirm db-add-column-confirm" onclick={handleAddColumn}>
            Add
          </button>
        </div>
      </div>
      <div class="click-overlay" onclick={() => showAddColumn = false}></div>
    {/if}

    <!-- Context menu for column headers -->
    {#if contextMenuColumnId}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
        class="db-context-menu"
        style="left: {contextMenuX}px; top: {contextMenuY}px;"
        onclick={handleContextMenuClick}
      >
        {#if contextMenuColumn()?.type !== 'checkbox'}
          {#if contextMenuColumn()?.type === 'select' || contextMenuColumn()?.type === 'multi_select'}
            <button class="dropdown-item" onclick={handleFilterSelectOptions}>
              Filter options…
            </button>
          {:else if contextMenuColumn()?.type === 'number'}
            <button class="dropdown-item" onclick={() => handleFilterNumber('eq')}>
              Equal to…
            </button>
            <button class="dropdown-item" onclick={() => handleFilterNumber('gt')}>
              Greater than…
            </button>
            <button class="dropdown-item" onclick={() => handleFilterNumber('lt')}>
              Less than…
            </button>
          {:else}
            <button class="dropdown-item" onclick={handleFilterContains}>
              Contains…
            </button>
          {/if}
        {/if}
        {#if contextMenuColumn()?.type === 'checkbox'}
          <button class="dropdown-item" onclick={() => handleFilterCheckbox('checked')}>
            Show Checked
          </button>
          <button class="dropdown-item" onclick={() => handleFilterCheckbox('unchecked')}>
            Show Unchecked
          </button>
          <button class="dropdown-item" onclick={() => handleFilterCheckbox('all')}>
            Show All
          </button>
        {/if}
        <div class="menu-separator"></div>
        <button class="dropdown-item" onclick={handleSortAsc}>
          Sort Ascending
        </button>
        <button class="dropdown-item" onclick={handleSortDesc}>
          Sort Descending
        </button>
        {#if sortColumnId === contextMenuColumnId}
          <button class="dropdown-item" onclick={handleRemoveSort}>
            Remove Sort
          </button>
        {/if}
        <div class="menu-separator"></div>
        <button class="dropdown-item" onclick={handleOpenColumnEditor}>
          Edit column…
        </button>
        {#if confirmDeleteColumnId === contextMenuColumnId}
          <button class="dropdown-item dropdown-item--danger" onclick={() => handleDeleteColumn(contextMenuColumnId ?? '')}>
            Confirm Delete Column
          </button>
          <button class="dropdown-item" onclick={() => confirmDeleteColumnId = null}>
            Cancel
          </button>
        {:else}
          <button class="dropdown-item dropdown-item--danger" onclick={() => confirmDeleteColumnId = contextMenuColumnId}>
            Delete Column
          </button>
        {/if}
      </div>
      <div class="click-overlay" onclick={closeContextMenu}></div>
    {/if}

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
    border-radius: var(--border-radius-sm);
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
    border-radius: var(--border-radius-sm);
    color: var(--color-db-header-text, #111827);
    background: var(--color-db-name-input-bg, transparent);
    outline: none;
    min-width: 100px;
  }

  /* View switcher */
  .db-view-switcher {
    display: flex;
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: var(--border-radius-md);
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
    border-radius: var(--border-radius-md);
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

  /* Filters bar */
  .db-filters-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 16px;
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    background: var(--color-surface-secondary, #f9fafb);
  }

  .db-filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--modal-radius);
    font-size: 12px;
    background: var(--color-db-select-bg, #e0e7ff);
    color: var(--color-db-select-text, #3730a3);
    border: 1px solid var(--color-db-select-border, #a5b4fc);
  }

  .db-filter-chip-label {
    font-weight: 500;
  }

  .db-filter-chip-option {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .db-filter-chip-remove {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 10px;
    padding: 0 2px;
    color: inherit;
    opacity: 0.7;
    transition: opacity 0.15s ease;
  }

  .db-filter-chip-remove:hover {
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
    table-layout: auto;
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
    user-select: none;
    cursor: pointer;
  }

  .db-th--sorted {
    background: var(--color-db-cell-active, #eff6ff);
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
  .db-add-column-dropdown {
    position: fixed;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #dddddd);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 8px;
    z-index: var(--z-index-modal-above);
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

  .db-add-column-confirm {
    font-size: 13px;
    padding: 4px 12px;
  }

  /* Context menu */
  .db-context-menu {
    position: fixed;
    z-index: calc(var(--z-index-modal) + 1);
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #dddddd);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 180px;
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
</style>