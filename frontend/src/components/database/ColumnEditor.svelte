<script lang="ts">
  /**
   * ColumnEditor — modal for managing database columns.
   * Add new columns, rename existing, delete columns (with confirmation),
   * reorder columns via up/down arrows.
   * Supports options editor for select/multi_select columns.
   */
  import Modal from '@components/Modal.svelte';
  import X from 'lucide-svelte/icons/x';
  import Pencil from 'lucide-svelte/icons/pencil';
  import Settings from 'lucide-svelte/icons/settings';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import { looksLikeTasks } from '@utils/taskColumns';
  import type { ColumnDef, ColumnType } from '@app-types/index';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
    columns: ColumnDef[];
    onAddColumn: (name: string, type: ColumnType, options?: string[]) => void;
    onRenameColumn: (columnId: string, newName: string) => void;
    onDeleteColumn: (columnId: string) => void;
    onReorderColumns: (columnIds: string[]) => void;
    onUpdateColumnOptions: (columnId: string, options: string[]) => void;
    /** Whether the rows count as tasks, when the columns fit. */
    tasks: boolean;
    onSetTasks: (on: boolean) => void;
  }

  let {
    isOpen,
    onClose,
    columns,
    onAddColumn,
    onRenameColumn,
    onDeleteColumn,
    onReorderColumns,
    onUpdateColumnOptions,
    tasks,
    onSetTasks,
  }: Props = $props();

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

  // Add column form state
  let newColumnName = $state('');
  let newColumnType = $state<ColumnType>('text');
  let newColumnOptions = $state<string[]>([]);
  let newOptionInput = $state('');

  // Inline rename state
  let renamingColumnId = $state<string | null>(null);
  let renameValue = $state('');

  // Delete confirmation
  let confirmDeleteColumnId = $state<string | null>(null);

  // Options editing state
  let editingOptionsColumnId = $state<string | null>(null);
  let editingOptionsValue = $state<string[]>([]);
  let editingOptionInput = $state('');

  const showOptionsEditor = $derived(
    newColumnType === 'select' || newColumnType === 'multi_select'
  );

  function handleAddColumn(): void {
    const name = newColumnName.trim();
    if (!name) return;
    onAddColumn(name, newColumnType, showOptionsEditor ? newColumnOptions : undefined);
    newColumnName = '';
    newColumnType = 'text';
    newColumnOptions = [];
    newOptionInput = '';
  }

  function addNewOption(): void {
    const val = newOptionInput.trim();
    if (!val || newColumnOptions.includes(val)) return;
    newColumnOptions = [...newColumnOptions, val];
    newOptionInput = '';
  }

  function removeNewOption(index: number): void {
    newColumnOptions = newColumnOptions.filter((_, i) => i !== index);
  }

  function startRename(columnId: string, currentName: string): void {
    renamingColumnId = columnId;
    renameValue = currentName;
  }

  function confirmRename(): void {
    if (renamingColumnId && renameValue.trim()) {
      onRenameColumn(renamingColumnId, renameValue.trim());
    }
    renamingColumnId = null;
  }

  function cancelRename(): void {
    renamingColumnId = null;
  }

  function startDelete(columnId: string): void {
    confirmDeleteColumnId = columnId;
  }

  function confirmDelete(): void {
    if (confirmDeleteColumnId) {
      onDeleteColumn(confirmDeleteColumnId);
    }
    confirmDeleteColumnId = null;
  }

  function cancelDelete(): void {
    confirmDeleteColumnId = null;
  }

  function startEditOptions(columnId: string, options: string[]): void {
    editingOptionsColumnId = columnId;
    editingOptionsValue = [...options];
    editingOptionInput = '';
  }

  function addEditingOption(): void {
    const val = editingOptionInput.trim();
    if (!val || editingOptionsValue.includes(val)) return;
    editingOptionsValue = [...editingOptionsValue, val];
    editingOptionInput = '';
  }

  function removeEditingOption(index: number): void {
    editingOptionsValue = editingOptionsValue.filter((_, i) => i !== index);
  }

  function saveEditingOptions(): void {
    if (editingOptionsColumnId && editingOptionsValue) {
      onUpdateColumnOptions(editingOptionsColumnId, [...editingOptionsValue]);
    }
    editingOptionsColumnId = null;
  }

  function cancelEditOptions(): void {
    editingOptionsColumnId = null;
  }

  function moveColumnUp(index: number): void {
    if (index <= 0) return;
    const ids = columns.map(c => c.id);
    [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
    onReorderColumns(ids);
  }

  function moveColumnDown(index: number): void {
    if (index >= columns.length - 1) return;
    const ids = columns.map(c => c.id);
    [ids[index], ids[index + 1]] = [ids[index + 1], ids[index]];
    onReorderColumns(ids);
  }

  function resetFormState(): void {
    newColumnName = '';
    newColumnType = 'text';
    newColumnOptions = [];
    newOptionInput = '';
    renamingColumnId = null;
    confirmDeleteColumnId = null;
    editingOptionsColumnId = null;
  }
</script>

{#snippet optionsListAndInput(
  options: string[],
  inputValue: string,
  setInputValue: (value: string) => void,
  onAdd: () => void,
  onRemove: (index: number) => void,
)}
  <div class="column-options-list">
    {#each options as opt, i}
      <span class="column-option-pill">
        {opt}
        <button class="column-option-remove" onclick={() => onRemove(i)} aria-label="Remove option">
          <X size={11} strokeWidth={2} />
        </button>
      </span>
    {/each}
  </div>
  <div class="column-option-input-row">
    <input
      class="modal-input column-option-input"
      type="text"
      placeholder="Add option"
      value={inputValue}
      oninput={(e) => setInputValue(e.currentTarget.value)}
      onkeydown={(e) => e.key === 'Enter' && onAdd()}
    />
    <button class="btn-confirm column-option-add-btn" onclick={onAdd}>
      Add
    </button>
  </div>
{/snippet}

<Modal {isOpen} onClose={() => { resetFormState(); onClose(); }} dialogClass="column-editor-modal">
  <h3 class="modal-title">Column Manager</h3>

  <!-- Add Column Form -->
  <div class="column-add-form">
    <div class="column-add-form-row">
      <input
        class="modal-input column-add-name"
        type="text"
        placeholder="Column name"
        bind:value={newColumnName}
        onkeydown={(e) => e.key === 'Enter' && (showOptionsEditor ? addNewOption() : handleAddColumn())}
      />
      <select class="modal-input column-add-type" bind:value={newColumnType}>
        {#each COLUMN_TYPES as ct}
          <option value={ct.value}>{ct.label}</option>
        {/each}
      </select>
    </div>
    {#if showOptionsEditor}
      <div class="column-options-editor">
        {@render optionsListAndInput(
          newColumnOptions,
          newOptionInput,
          (v) => { newOptionInput = v; },
          addNewOption,
          removeNewOption,
        )}
      </div>
    {/if}
    <button
      class="btn-confirm column-add-btn"
      onclick={handleAddColumn}
      disabled={!newColumnName.trim()}
    >
      + Add Column
    </button>
  </div>

  <!-- Existing Columns List -->
  <div class="column-list">
    <h4 class="column-list-title">Existing Columns</h4>
    {#each columns as column, index}
      <div class="column-list-item">
        <div class="column-list-item-main">
          {#if renamingColumnId === column.id}
            <input
              class="modal-input column-rename-input"
              type="text"
              bind:value={renameValue}
              onkeydown={(e) => {
                if (e.key === 'Enter') confirmRename();
                if (e.key === 'Escape') cancelRename();
              }}
              onblur={confirmRename}
            />
          {:else}
            <span class="column-list-name">{column.name}</span>
            <span class="column-list-type">
              {column.type === 'multi_select' ? 'multi-select' : column.type}
            </span>
          {/if}
        </div>
        <div class="column-list-actions">
          <button
            class="column-action-btn"
            onclick={() => moveColumnUp(index)}
            disabled={index === 0}
            title="Move up"
          >
            ↑
          </button>
          <button
            class="column-action-btn"
            onclick={() => moveColumnDown(index)}
            disabled={index === columns.length - 1}
            title="Move down"
          >
            ↓
          </button>
          {#if renamingColumnId !== column.id}
            <button
              class="column-action-btn"
              onclick={() => startRename(column.id, column.name)}
              title="Rename"
              aria-label="Rename column"
            >
              <Pencil size={13} strokeWidth={1.75} />
            </button>
          {/if}
          {#if (column.type === 'select' || column.type === 'multi_select') && editingOptionsColumnId !== column.id}
            <button
              class="column-action-btn"
              onclick={() => startEditOptions(column.id, column.options ?? [])}
              title="Edit options"
              aria-label="Edit options"
            >
              <Settings size={13} strokeWidth={1.75} />
            </button>
          {/if}
          {#if confirmDeleteColumnId === column.id}
            <span class="column-delete-confirm">
              <button class="btn-danger column-delete-confirm-btn" onclick={confirmDelete}>
                Confirm
              </button>
              <button class="btn-cancel column-delete-cancel-btn" onclick={cancelDelete}>
                Cancel
              </button>
            </span>
          {:else}
            <button
              class="column-action-btn column-action-btn--danger"
              onclick={() => startDelete(column.id)}
              title="Delete column"
              aria-label="Delete column"
            >
              <Trash2 size={13} strokeWidth={1.75} />
            </button>
          {/if}
        </div>
      </div>
      <!-- Options editor for this column -->
      {#if editingOptionsColumnId === column.id}
        <div class="column-options-editor column-options-editor--inline">
          {@render optionsListAndInput(
            editingOptionsValue,
            editingOptionInput,
            (v) => { editingOptionInput = v; },
            addEditingOption,
            removeEditingOption,
          )}
          <div class="column-options-actions">
            <button class="btn-cancel" onclick={cancelEditOptions}>Close</button>
            <button class="btn-confirm" onclick={saveEditingOptions}>Done</button>
          </div>
        </div>
      {/if}
    {/each}
  </div>

  {#if looksLikeTasks(columns)}
    <label class="column-tasks">
      <input type="checkbox" checked={tasks} onchange={(e) => onSetTasks(e.currentTarget.checked)} />
      <span>
        Count the rows as tasks
        <small>They are listed on Today and on folder pages until they are done.</small>
      </span>
    </label>
  {/if}

  <div class="modal-actions">
    <div class="modal-actions__spacer"></div>
    <button class="btn-cancel" onclick={() => { resetFormState(); onClose(); }}>
      Close
    </button>
  </div>
</Modal>

<style>
  .column-editor-modal {
    max-width: 520px !important;
  }

  .column-add-form {
    margin-bottom: 16px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .column-add-form-row {
    display: flex;
    gap: 8px;
    margin-bottom: 8px;
  }

  .column-add-name {
    flex: 1;
    font-size: 13px;
  }

  .column-add-type {
    flex: 0 0 130px;
    font-size: 13px;
  }

  .column-add-btn {
    font-size: 13px;
    padding: 6px 12px;
  }

  /* Options editor */
  .column-options-editor {
    margin-bottom: 8px;
    padding: 8px;
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
  }

  .column-options-editor--inline {
    margin: 4px 0 8px;
  }

  .column-options-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 6px;
  }

  .column-option-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--border-radius-lg);
    font-size: 12px;
    background: var(--color-db-select-bg);
    color: var(--color-db-select-text);
  }

  .column-option-remove {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 10px;
    color: var(--color-danger-bright);
    padding: 0;
    line-height: 1;
  }

  .column-option-input-row {
    display: flex;
    gap: 6px;
  }

  .column-option-input {
    flex: 1;
    font-size: 12px;
    padding: 4px 8px;
  }

  .column-option-add-btn {
    font-size: 12px;
    padding: 4px 10px;
  }

  .column-options-actions {
    display: flex;
    gap: 6px;
    margin-top: 6px;
    justify-content: flex-end;
  }

  /* Existing columns list */
  .column-list {
    max-height: 300px;
    overflow-y: auto;
  }

  .column-tasks {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 12px 0;
    font-size: 13px;
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .column-tasks small {
    display: block;
    font-size: 12px;
    color: var(--color-text-secondary);
  }

  .column-list-title {
    margin: 0 0 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .column-list-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    margin-bottom: 4px;
    gap: 8px;
  }

  .column-list-item-main {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
  }

  .column-list-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .column-list-type {
    font-size: 11px;
    color: var(--color-text-tertiary);
    text-transform: none;
  }

  .column-rename-input {
    width: 100%;
    font-size: 13px;
    padding: 2px 6px;
  }

  .column-list-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .column-action-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 2px 4px;
    font-size: 14px;
    border-radius: var(--border-radius-sm);
    color: var(--color-text-secondary);
    transition: background 0.15s ease, color 0.15s ease;
    line-height: 1;
  }

  .column-action-btn:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .column-action-btn:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }

  .column-action-btn--danger:hover:not(:disabled) {
    color: var(--color-danger-bright);
  }

  .column-delete-confirm {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .column-delete-confirm-btn,
  .column-delete-cancel-btn {
    font-size: 11px;
    padding: 2px 8px;
  }
</style>