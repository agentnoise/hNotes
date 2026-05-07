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
  import { isInitialized as isWorkspaceInitialized } from '@stores/workspaceStore.svelte';
  import type { ColumnType, ColumnDef, ColumnDefRequest, DatabaseRow } from '@app-types/index';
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
  const workspaceInitialized = $derived(isWorkspaceInitialized());

  // State for add-column panel (position: fixed, rendered outside table)
  let showAddColumn = $state(false);
  let addColumnX = $state(0);
  let addColumnY = $state(0);
  let newColumnName = $state('');
  let newColumnType = $state<ColumnType>('text');
  let newColumnOptions = $state('');

  // State for context menu (column right-click: sort + delete)
  let contextMenuColumnId = $state<string | null>(null);
  let contextMenuX = $state(0);
  let contextMenuY = $state(0);

  // State for options editor panel (position: fixed, rendered outside table)
  let optionsEditorColumnId = $state<string | null>(null);
  let optionsEditorX = $state(0);
  let optionsEditorY = $state(0);
  let optionsEditorValue = $state('');

  // ---- Kanban state ----
  // Which select column to group by (null = auto: first select column)
  let kanbanGroupColumnId = $state<string | null>(null);
  // HTML5 drag-and-drop tracking
  let draggedRowId = $state<string | null>(null);
  let dragOverLane = $state<string | null>(null);
  // Inline title editing on cards
  let editingCardId = $state<string | null>(null);
  let editingCardTitle = $state('');
  let cardTitleInputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (editingCardId && cardTitleInputEl) {
      cardTitleInputEl.focus();
      cardTitleInputEl.select();
    }
  });

  // Derived: all select-type columns available for grouping
  const selectColumns = $derived(schema?.columns.filter(c => c.type === 'select') ?? []);

  // Derived: the first editable "title" column for kanban cards (non-grouping text/number/url/note_link)
  const kanbanTitleColumn = $derived(
    schema?.columns.find(c =>
      c.id !== kanbanGroupColumn?.id &&
      (c.type === 'text' || c.type === 'number' || c.type === 'url' || c.type === 'note_link')
    ) ?? null
  );

  // Derived: active grouping column (explicit pick or first select column)
  const kanbanGroupColumn = $derived(
    kanbanGroupColumnId
      ? (schema?.columns.find(c => c.id === kanbanGroupColumnId) ?? null)
      : (schema?.columns.find(c => c.type === 'select') ?? null)
  );

  // Derived: lane keys = options + '' sentinel for "no value"
  const kanbanLaneKeys = $derived([...(kanbanGroupColumn?.options ?? []), '']);

  // Derived: rows bucketed by lane value
  const kanbanGrouped = $derived.by(() => {
    const col = kanbanGroupColumn;
    const buckets: Record<string, DatabaseRow[]> = {};
    for (const key of kanbanLaneKeys) buckets[key] = [];
    for (const row of rows) {
      const val = col ? ((row.fields[col.id] as string) || '') : '';
      const bucket = val in buckets ? val : '';
      buckets[bucket].push(row);
    }
    return buckets;
  });

  // Returns a display title for a kanban card (first non-grouping text/number/url field)
  function getCardTitle(row: DatabaseRow): string {
    if (!schema) return 'Untitled';
    const titleCol = schema.columns.find(c =>
      c.id !== kanbanGroupColumn?.id &&
      (c.type === 'text' || c.type === 'number' || c.type === 'url' || c.type === 'note_link')
    );
    if (titleCol) {
      const v = row.fields[titleCol.id];
      if (v !== null && v !== undefined && v !== '') return String(v);
    }
    return 'Untitled';
  }

  // Returns up to 3 secondary field values for a card (non-title, non-grouping)
  function getCardFields(row: DatabaseRow): { name: string; value: string; type: string }[] {
    if (!schema) return [];
    const titleCol = schema.columns.find(c =>
      c.id !== kanbanGroupColumn?.id &&
      (c.type === 'text' || c.type === 'number' || c.type === 'url' || c.type === 'note_link')
    );
    return schema.columns
      .filter(c => c.id !== kanbanGroupColumn?.id && c.id !== titleCol?.id)
      .slice(0, 3)
      .map(c => {
        const v = row.fields[c.id];
        let display = '';
        if (v === null || v === undefined || v === '') display = '';
        else if (Array.isArray(v)) display = v.join(', ');
        else if (typeof v === 'boolean') display = v ? '✓' : '';
        else display = String(v);
        return { name: c.name, value: display, type: c.type };
      })
      .filter(f => f.value !== '');
  }

  async function handleKanbanDrop(lane: string): Promise<void> {
    if (!draggedRowId || !kanbanGroupColumn) return;
    await storeUpdateCell(databasePath, draggedRowId, kanbanGroupColumn.id, lane);
    draggedRowId = null;
    dragOverLane = null;
  }

  async function handleKanbanAddCard(lane: string): Promise<void> {
    if (!kanbanGroupColumn) return;
    const rowId = await storeAddRow(databasePath);
    if (rowId && lane !== '') {
      await storeUpdateCell(databasePath, rowId, kanbanGroupColumn.id, lane);
    }
  }

  async function handleKanbanDeleteCard(rowId: string): Promise<void> {
    await storeDeleteRow(databasePath, rowId);
  }

  function startEditCardTitle(row: DatabaseRow): void {
    if (!kanbanTitleColumn) return;
    editingCardId = row.id;
    const v = row.fields[kanbanTitleColumn.id];
    editingCardTitle = typeof v === 'string' ? v : v !== null && v !== undefined ? String(v) : '';
  }

  function commitCardTitle(): void {
    if (!editingCardId || !kanbanTitleColumn) return;
    handleCellSave(editingCardId, kanbanTitleColumn.id, editingCardTitle);
    editingCardId = null;
  }

  function cancelCardTitle(): void {
    editingCardId = null;
  }

  // ---- Inline name editing ----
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

  // Load database on mount / when databasePath or workspace initialization changes.
  // Waits for workspace store to be initialized so workspaceRoot is correctly set.
  let loadGeneration = 0;
  $effect(() => {
    const path = databasePath;
    if (!path) return;
    if (!workspaceInitialized) return;
    const thisGeneration = ++loadGeneration;
    loadDatabase(path).then(() => {
      if (loadGeneration !== thisGeneration) return;
    });
  });

  // Clean up store state when the component unmounts
  $effect(() => {
    return () => {
      clearDatabase();
    };
  });

  // Close all floating panels on outside click
  $effect(() => {
    function handleClickOutside(): void {
      showAddColumn = false;
      contextMenuColumnId = null;
      optionsEditorColumnId = null;
    }
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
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
    contextMenuColumnId = null;
  }

  function handleContextMenu(event: MouseEvent, columnId: string): void {
    event.preventDefault();
    contextMenuColumnId = columnId;
    const menuWidth = 200;
    const menuHeight = 120;
    let x = event.clientX;
    let y = event.clientY;
    if (x + menuWidth > window.innerWidth) x = window.innerWidth - menuWidth - 4;
    if (y + menuHeight > window.innerHeight) y = window.innerHeight - menuHeight - 4;
    contextMenuX = Math.max(0, x);
    contextMenuY = Math.max(0, y);
  }

  function closeContextMenu(): void {
    contextMenuColumnId = null;
  }

  function handleSortAsc(): void {
    closeContextMenu();
  }

  function handleSortDesc(): void {
    closeContextMenu();
  }

  // Open the fixed-position options editor for a select/multi_select column
  function handleOptionsIconClick(event: MouseEvent, columnId: string): void {
    event.stopPropagation();
    const btn = event.currentTarget as HTMLButtonElement;
    const rect = btn.getBoundingClientRect();
    const panelWidth = 240;
    let x = rect.left;
    let y = rect.bottom + 4;
    if (x + panelWidth > window.innerWidth) x = window.innerWidth - panelWidth - 4;
    optionsEditorColumnId = columnId;
    optionsEditorX = Math.max(0, x);
    optionsEditorY = y;
    const col = columnById(columnId);
    optionsEditorValue = (col?.options ?? []).join(', ');
  }

  function closeOptionsEditor(): void {
    optionsEditorColumnId = null;
  }

  async function handleSaveOptions(): Promise<void> {
    if (!optionsEditorColumnId) return;
    const options = optionsEditorValue.split(',').map(o => o.trim()).filter(Boolean);
    await storeUpdateColumnOptions(databasePath, optionsEditorColumnId, options);
    closeOptionsEditor();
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
    const btn = event.currentTarget as HTMLButtonElement;
    const rect = btn.getBoundingClientRect();
    const panelWidth = 240;
    let x = rect.right - panelWidth;
    let y = rect.bottom + 4;
    if (x < 0) x = 0;
    if (y + 200 > window.innerHeight) y = rect.top - 200 - 4;
    addColumnX = x;
    addColumnY = Math.max(0, y);
    showAddColumn = !showAddColumn;
  }

  function handleFloatingPanelClick(event: MouseEvent): void {
    event.stopPropagation();
  }

  function handleContextMenuClick(event: MouseEvent): void {
    event.stopPropagation();
  }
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
                  <span class="db-th-content">
                    <span class="db-th-name">{column.name}</span>
                    <span class="db-th-type">{column.type === 'multi_select' ? 'multi-select' : column.type}</span>
                  </span>
                  {#if isSelectType(column.type)}
                    <button
                      class="db-th-options-btn"
                      onclick={(e) => handleOptionsIconClick(e, column.id)}
                      title="Edit options"
                    >⚙</button>
                  {/if}
                </th>
              {/each}
              <th class="db-th db-th--actions">
                <button
                  class="db-btn db-btn--small"
                  onclick={handleAddColumnClick}
                  title="Add column"
                >
                  +
                </button>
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
      <!-- Kanban View -->
      {#if kanbanGroupColumn}
        <!-- Toolbar: group column picker (shown only when >1 select column exists) -->
        {#if selectColumns.length > 1}
          <div class="db-kanban-toolbar">
            <label class="db-kanban-toolbar-label" for="kanban-group-select">Group by:</label>
            <select
              id="kanban-group-select"
              class="db-kanban-group-select"
              bind:value={kanbanGroupColumnId}
            >
              {#each selectColumns as col}
                <option value={col.id}>{col.name}</option>
              {/each}
            </select>
          </div>
        {/if}

        <div class="db-kanban">
          {#each kanbanLaneKeys as lane}
            {@const laneLabel = lane === '' ? 'No value' : lane}
            {@const laneRows = kanbanGrouped[lane] ?? []}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="db-kanban-lane"
              class:db-kanban-lane--drag-over={dragOverLane === lane}
              ondragover={(e) => { e.preventDefault(); dragOverLane = lane; }}
              ondragleave={() => { if (dragOverLane === lane) dragOverLane = null; }}
              ondrop={() => handleKanbanDrop(lane)}
            >
              <div class="db-kanban-lane-header">
                <span class="db-kanban-lane-name">{laneLabel}</span>
                <span class="db-kanban-lane-count">{laneRows.length}</span>
              </div>

              <div class="db-kanban-cards">
                {#each laneRows as row (row.id)}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div
                    class="db-kanban-card"
                    class:db-kanban-card--dragging={draggedRowId === row.id}
                    draggable="true"
                    ondragstart={() => { draggedRowId = row.id; }}
                    ondragend={() => { draggedRowId = null; dragOverLane = null; }}
                  >
                    <div class="db-kanban-card-top">
                      {#if editingCardId === row.id && kanbanTitleColumn}
                        <input
                          class="db-kanban-card-title-input"
                          type="text"
                          bind:value={editingCardTitle}
                          bind:this={cardTitleInputEl}
                          onblur={commitCardTitle}
                          onkeydown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); commitCardTitle(); }
                            else if (e.key === 'Escape') { e.preventDefault(); cancelCardTitle(); }
                          }}
                        />
                      {:else}
                        <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
                        <span
                          class="db-kanban-card-title"
                          class:db-kanban-card-title--editable={!!kanbanTitleColumn}
                          onclick={(e) => { e.stopPropagation(); startEditCardTitle(row); }}
                        >{getCardTitle(row)}</span>
                      {/if}
                      <button
                        class="db-kanban-card-delete"
                        onclick={() => handleKanbanDeleteCard(row.id)}
                        title="Delete"
                      >×</button>
                    </div>
                    {#each getCardFields(row) as field}
                      <div class="db-kanban-card-field">
                        <span class="db-kanban-card-field-name">{field.name}:</span>
                        {#if field.type === 'checkbox'}
                          <span class="db-kanban-card-field-value">{field.value}</span>
                        {:else if field.type === 'select' || field.type === 'multi_select'}
                          <span class="db-select-pill db-kanban-card-pill">{field.value}</span>
                        {:else}
                          <span class="db-kanban-card-field-value">{field.value}</span>
                        {/if}
                      </div>
                    {/each}
                  </div>
                {/each}
              </div>

              <button
                class="db-kanban-add-card"
                onclick={() => handleKanbanAddCard(lane)}
              >
                + Add card
              </button>
            </div>
          {/each}
        </div>
      {:else}
        <div class="db-kanban-no-select">
          <p>Kanban view requires a <strong>Select</strong> column to group by.</p>
          <p>Add a select column in the Table view to use Kanban.</p>
          <button class="btn-confirm" onclick={() => setCurrentView('table')}>
            Switch to Table View
          </button>
        </div>
      {/if}
    {/if}

    <!-- Add column panel (position: fixed, outside table to avoid overflow clipping) -->
    {#if showAddColumn}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
        class="db-floating-panel db-add-column-panel"
        style="left: {addColumnX}px; top: {addColumnY}px;"
        onclick={handleFloatingPanelClick}
      >
        <div class="db-add-column-form">
          <!-- svelte-ignore a11y_autofocus -->
          <input
            class="modal-input db-add-column-name"
            type="text"
            placeholder="Column name"
            bind:value={newColumnName}
            autofocus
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
      <div class="click-overlay" onclick={() => { showAddColumn = false; }}></div>
    {/if}

    <!-- Options editor panel (position: fixed, outside table) -->
    {#if optionsEditorColumnId}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
        class="db-floating-panel db-options-panel"
        style="left: {optionsEditorX}px; top: {optionsEditorY}px;"
        onclick={handleFloatingPanelClick}
      >
        <label class="db-options-label">Options (comma-separated)</label>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="modal-input db-options-input"
          type="text"
          bind:value={optionsEditorValue}
          placeholder="Todo, In Progress, Done"
          autofocus
          onkeydown={(e) => { if (e.key === 'Enter') handleSaveOptions(); else if (e.key === 'Escape') closeOptionsEditor(); }}
        />
        <div class="db-options-actions">
          <button class="btn-confirm db-options-save" onclick={handleSaveOptions}>Save</button>
          <button class="db-btn db-btn--small" onclick={closeOptionsEditor}>Cancel</button>
        </div>
      </div>
      <div class="click-overlay" onclick={closeOptionsEditor}></div>
    {/if}

    <!-- Context menu for column headers (sort + delete only) -->
    {#if contextMenuColumnId}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
        class="db-context-menu"
        style="left: {contextMenuX}px; top: {contextMenuY}px;"
        onclick={handleContextMenuClick}
      >
        <button class="dropdown-item" onclick={handleSortAsc}>Sort Ascending</button>
        <button class="dropdown-item" onclick={handleSortDesc}>Sort Descending</button>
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
    padding: 6px 8px;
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
    /* No overflow:hidden here — prevents floating panel from being clipped */
  }

  .db-th:last-child {
    border-right: none;
  }

  /* Inner content row: name + type badge, with truncation */
  .db-th-content {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    max-width: calc(100% - 20px);
    overflow: hidden;
  }

  .db-th-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .db-th-type {
    font-weight: 400;
    font-size: 10px;
    text-transform: none;
    letter-spacing: 0;
    color: var(--color-text-tertiary, #9ca3af);
    flex-shrink: 0;
  }

  /* Gear icon for select/multi_select column headers */
  .db-th-options-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0 2px;
    border: none;
    background: transparent;
    font-size: 12px;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.15s ease;
    vertical-align: middle;
    line-height: 1;
    color: var(--color-text-secondary, #6b7280);
  }

  .db-th:hover .db-th-options-btn {
    opacity: 1;
  }

  .db-th-options-btn:hover {
    color: var(--color-interactive, #3b82f6);
  }

  .db-th--actions {
    width: 36px;
    min-width: 36px;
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

  /* Shared floating panel base (position: fixed, outside table) */
  .db-floating-panel {
    position: fixed;
    z-index: 1001;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #dddddd);
    border-radius: 6px;
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 8px;
  }

  /* Add column panel */
  .db-add-column-panel {
    min-width: 220px;
  }

  .db-add-column-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .db-add-column-name,
  .db-add-column-type,
  .db-add-column-options {
    font-size: 13px;
  }

  .db-add-column-confirm {
    font-size: 13px;
    padding: 4px 12px;
  }

  /* Options editor panel */
  .db-options-panel {
    min-width: 240px;
    display: flex;
    flex-direction: column;
    gap: 6px;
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

  /* Kanban toolbar */
  .db-kanban-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 16px;
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    background: var(--color-surface-secondary, #f9fafb);
    flex-shrink: 0;
  }

  .db-kanban-toolbar-label {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
  }

  .db-kanban-group-select {
    font-size: 12px;
    padding: 2px 6px;
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: 4px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }

  /* Kanban board */
  .db-kanban {
    flex: 1;
    display: flex;
    flex-direction: row;
    gap: 12px;
    padding: 16px;
    overflow-x: auto;
    overflow-y: hidden;
    align-items: flex-start;
  }

  /* Lane */
  .db-kanban-lane {
    display: flex;
    flex-direction: column;
    min-width: 240px;
    max-width: 280px;
    width: 260px;
    flex-shrink: 0;
    background: var(--color-db-header-bg, #f3f4f6);
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: 8px;
    padding: 10px;
    gap: 8px;
    max-height: 100%;
    overflow: hidden;
    transition: border-color 0.15s ease, background 0.15s ease;
  }

  .db-kanban-lane--drag-over {
    border-color: var(--color-interactive, #3b82f6);
    background: var(--color-db-lane-drag, #eff6ff);
  }

  .db-kanban-lane-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
  }

  .db-kanban-lane-name {
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-db-header-text, #111827);
  }

  .db-kanban-lane-count {
    font-size: 11px;
    color: var(--color-text-tertiary, #9ca3af);
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: 10px;
    padding: 1px 7px;
    font-weight: 600;
  }

  /* Cards scroll area */
  .db-kanban-cards {
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
    flex: 1;
    min-height: 40px;
  }

  /* Card */
  .db-kanban-card {
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-db-border, #d1d5db);
    border-radius: 6px;
    padding: 8px 10px;
    cursor: grab;
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: box-shadow 0.15s ease, opacity 0.15s ease;
    user-select: none;
  }

  .db-kanban-card:hover {
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1);
    border-color: var(--color-interactive, #3b82f6);
  }

  .db-kanban-card--dragging {
    opacity: 0.4;
    cursor: grabbing;
  }

  .db-kanban-card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 4px;
  }

  .db-kanban-card-title {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary, #374151);
    word-break: break-word;
    flex: 1;
  }

  .db-kanban-card-title--editable {
    cursor: text;
  }

  .db-kanban-card-title--editable:hover {
    text-decoration: underline dotted var(--color-text-tertiary, #9ca3af);
  }

  .db-kanban-card-title-input {
    flex: 1;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary, #374151);
    border: 1px solid var(--color-border-focus, #3b82f6);
    border-radius: 3px;
    padding: 1px 4px;
    outline: none;
    background: var(--color-surface-primary, #ffffff);
    width: 100%;
    box-sizing: border-box;
  }

  .db-kanban-card-delete {
    border: none;
    background: transparent;
    font-size: 14px;
    line-height: 1;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    opacity: 0;
    padding: 0 2px;
    flex-shrink: 0;
    transition: opacity 0.12s ease, color 0.12s ease;
  }

  .db-kanban-card:hover .db-kanban-card-delete {
    opacity: 1;
  }

  .db-kanban-card-delete:hover {
    color: var(--color-danger-bright, #ef4444);
  }

  .db-kanban-card-field {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    flex-wrap: wrap;
  }

  .db-kanban-card-field-name {
    color: var(--color-text-tertiary, #9ca3af);
    white-space: nowrap;
  }

  .db-kanban-card-field-value {
    color: var(--color-text-secondary, #6b7280);
    word-break: break-word;
  }

  .db-kanban-card-pill {
    font-size: 11px;
    padding: 1px 6px;
  }

  /* Add card button */
  .db-kanban-add-card {
    display: block;
    width: 100%;
    padding: 6px 8px;
    border: 1px dashed var(--color-db-border, #d1d5db);
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-tertiary, #9ca3af);
    font-size: 12px;
    cursor: pointer;
    text-align: left;
    transition: all 0.15s ease;
    flex-shrink: 0;
  }

  .db-kanban-add-card:hover {
    border-color: var(--color-interactive, #3b82f6);
    color: var(--color-interactive, #3b82f6);
    background: var(--color-db-lane-drag, #eff6ff);
  }

  /* No select column placeholder */
  .db-kanban-no-select {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: 8px;
    color: var(--color-text-secondary, #6b7280);
    text-align: center;
  }

  .db-kanban-no-select p {
    margin: 0;
  }
</style>
