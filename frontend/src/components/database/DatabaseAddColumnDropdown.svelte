<script lang="ts">
  /**
   * DatabaseAddColumnDropdown — the inline + column form that pops
   * out of the table header's trailing + button.
   *
   * Shape: a fixed-position card with a name input + type select +
   * Add button. The click-overlay backdrop is rendered alongside so
   * clicking outside closes the dropdown.
   *
   * Owns nothing it doesn't have to: the parent supplies the position
   * coords (already computed from the trigger's bounding rect), the
   * editable name/type as bindable state, and the column-type list
   * so the menu options stay in sync with the rest of the viewer.
   */
  import type { ColumnType } from '@app-types/index';

  interface ColumnTypeOption {
    value: ColumnType;
    label: string;
  }

  interface Props {
    /** Pixel coords for the dropdown — right anchor, top anchor.
     *  Parent uses `getBoundingClientRect()` to compute these. */
    anchorX: number;
    anchorY: number;
    /** Form fields. Bindable so the parent's persistence flow can
     *  reset them after a successful Add. */
    name: string;
    type: ColumnType;
    /** Available types (matches the parent's COLUMN_TYPES constant). */
    columnTypes: readonly ColumnTypeOption[];
    /** Commit the new column with the current name + type. The parent
     *  is responsible for clearing the form + closing the dropdown
     *  after the store call succeeds. */
    onAdd: () => void;
    /** Close the dropdown — used by both the backdrop click and the
     *  parent's outside-click effect. */
    onClose: () => void;
  }

  let {
    anchorX,
    anchorY,
    name = $bindable(),
    type = $bindable(),
    columnTypes,
    onAdd,
    onClose,
  }: Props = $props();

  function handleDropdownClick(event: MouseEvent): void {
    // Stop propagation so clicks INSIDE the dropdown don't trip the
    // document-level "close on outside click" listener the parent
    // installed in its $effect.
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
<div
  class="db-add-column-dropdown"
  style="right: {anchorX}px; top: {anchorY}px;"
  onclick={handleDropdownClick}
>
  <div class="db-add-column-form">
    <input
      class="modal-input db-add-column-name"
      type="text"
      placeholder="Column name"
      bind:value={name}
      onkeydown={(e) => e.key === 'Enter' && onAdd()}
    />
    <select class="modal-input db-add-column-type" bind:value={type}>
      {#each columnTypes as ct}
        <option value={ct.value}>{ct.label}</option>
      {/each}
    </select>
    <button class="btn-confirm db-add-column-confirm" onclick={onAdd}>
      Add
    </button>
  </div>
</div>
<div class="click-overlay" onclick={onClose}></div>

<style>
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
</style>
