<script lang="ts">
  /**
   * CreateDatabaseModal — modal for creating a new database.
   * Provides name input + optional column definitions.
   * Uses the global createDatabaseModal store for open/close state
   * and creation logic, so it can be opened from anywhere.
   */
  import Modal from '@components/Modal.svelte';
  import type { ColumnType, ColumnDefRequest } from '@app-types/index';
  import {
    getIsOpen,
    closeCreateDatabaseModal,
    confirmCreateDatabase,
  } from '@stores/createDatabaseModal.svelte';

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

  let dbName = $state('');
  let columns = $state<ColumnDefRequest[]>([
    { name: 'Name', type: 'text' },
  ]);

  function addColumn(): void {
    columns = [...columns, { name: '', type: 'text' }];
  }

  function removeColumn(index: number): void {
    columns = columns.filter((_, i) => i !== index);
  }

  function updateColumnName(index: number, newName: string): void {
    columns = columns.map((col, i) =>
      i === index ? { ...col, name: newName } : col
    );
  }

  function updateColumnType(index: number, newType: ColumnType): void {
    columns = columns.map((col, i) =>
      i === index ? { ...col, type: newType } : col
    );
  }

  function handleSubmit(): void {
    const trimmedName = dbName.trim();
    if (!trimmedName) return;
    const validColumns = columns
      .filter(c => c.name.trim())
      .map(c => ({ name: c.name.trim(), type: c.type }));
    confirmCreateDatabase(trimmedName, validColumns);
    resetForm();
  }

  function resetForm(): void {
    dbName = '';
    columns = [{ name: 'Name', type: 'text' }];
  }

  function handleClose(): void {
    resetForm();
    closeCreateDatabaseModal();
  }

  const canSubmit = $derived(dbName.trim().length > 0);

  // Focus database name input when modal opens
  let nameInputEl: HTMLInputElement | null = $state(null);
  $effect(() => {
    const open = getIsOpen();
    if (open) {
      requestAnimationFrame(() => {
        if (nameInputEl) {
          nameInputEl.focus();
          nameInputEl.select();
        }
      });
    }
  });
</script>

<Modal isOpen={getIsOpen()} onClose={handleClose} dialogClass="create-database-modal">
  <h3 class="modal-title">New Database</h3>

  <div class="modal-input-wrapper">
    <label class="modal-label" for="db-name-input">Database name</label>
    <input
      id="db-name-input"
      class="modal-input"
      type="text"
      placeholder="e.g., Project Tracker"
      bind:value={dbName}
      bind:this={nameInputEl}
      onkeydown={(e) => e.key === 'Enter' && canSubmit && handleSubmit()}
    />
  </div>

  <div class="create-db-columns-section">
    <div class="create-db-columns-header">
      <label class="modal-label">Columns</label>
      <button class="create-db-add-col-btn" onclick={addColumn}>
        + Add column
      </button>
    </div>
    {#each columns as col, index}
      <div class="create-db-column-row">
        <input
          class="modal-input create-db-col-name"
          type="text"
          placeholder="Column name"
          value={col.name}
          oninput={(e) => updateColumnName(index, (e.target as HTMLInputElement).value)}
        />
        <select
          class="modal-input create-db-col-type"
          value={col.type}
          onchange={(e) => updateColumnType(index, (e.target as HTMLSelectElement).value as ColumnType)}
        >
          {#each COLUMN_TYPES as ct}
            <option value={ct.value}>{ct.label}</option>
          {/each}
        </select>
        <button
          class="create-db-col-remove"
          onclick={() => removeColumn(index)}
          disabled={columns.length <= 1}
          title="Remove column"
        >
          ✕
        </button>
      </div>
    {/each}
  </div>

  <div class="modal-actions">
    <button class="btn-cancel" onclick={handleClose}>
      Cancel
    </button>
    <button class="btn-confirm" onclick={handleSubmit} disabled={!canSubmit}>
      Create
    </button>
  </div>
</Modal>

<style>
  .create-database-modal {
    max-width: 480px !important;
  }

  .create-db-columns-section {
    margin-bottom: 16px;
  }

  .create-db-columns-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }

  .create-db-add-col-btn {
    background: none;
    border: 1px dashed var(--color-db-border, #d1d5db);
    border-radius: 4px;
    padding: 2px 8px;
    font-size: 12px;
    color: var(--color-interactive, #3b82f6);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .create-db-add-col-btn:hover {
    border-color: var(--color-interactive, #3b82f6);
    background: var(--color-interactive-subtle, #eff6ff);
  }

  .create-db-column-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
  }

  .create-db-col-name {
    flex: 1;
    font-size: 13px;
    padding: 4px 8px;
  }

  .create-db-col-type {
    flex: 0 0 110px;
    font-size: 13px;
    padding: 4px 8px;
  }

  .create-db-col-remove {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 14px;
    color: var(--color-text-tertiary, #9ca3af);
    padding: 4px;
    border-radius: 4px;
    transition: color 0.15s ease;
  }

  .create-db-col-remove:hover:not(:disabled) {
    color: var(--color-danger-bright, #ef4444);
  }

  .create-db-col-remove:disabled {
    cursor: not-allowed;
    opacity: 0.3;
  }
</style>