<script lang="ts">
  /**
   * DatabaseColumnContextMenu — the right-click popup on a column
   * header. Shows type-appropriate filter actions (Contains / Equal
   * to / Filter options / Show Checked …), Sort Asc / Desc / Remove,
   * Edit column, and the two-step Delete Column confirmation.
   *
   * Positioning + the click-overlay backdrop live here too. The parent
   * passes the fixed coords (already clamped to the viewport) and we
   * apply them as inline styles. `confirmDeleteColumnId` is bindable
   * so the parent can clear it after a successful delete and the menu
   * can re-show the plain "Delete Column" button on next open.
   */
  import type { ColumnDef } from '@app-types/index';

  interface Props {
    /** The active column to act on. The menu auto-renders nothing
     *  when this is null (matches the parent's `{#if columnId}` gate
     *  pre-extraction). */
    column: ColumnDef | null;
    /** Pixel coords for the menu top-left. Already viewport-clamped. */
    x: number;
    y: number;
    /** True iff the active column has a current sort applied — drives
     *  the conditional "Remove Sort" item. */
    isSorted: boolean;
    /** Column id whose delete confirmation is active (bindable). */
    confirmDeleteColumnId: string | null;

    /** Filter actions — only the one matching the column type renders. */
    onFilterSelectOptions: () => void;
    onFilterNumber: (op: 'eq' | 'gt' | 'lt') => void;
    onFilterContains: () => void;
    onFilterCheckbox: (kind: 'checked' | 'unchecked' | 'all') => void;
    /** Sort actions. */
    onSortAsc: () => void;
    onSortDesc: () => void;
    onRemoveSort: () => void;
    /** Open the column-editor modal. */
    onOpenColumnEditor: () => void;
    /** Commit a column delete after the two-step confirm. */
    onDeleteColumn: (columnId: string) => void;
    /** Close the menu — used by the click-overlay. */
    onClose: () => void;
  }

  let {
    column,
    x,
    y,
    isSorted,
    confirmDeleteColumnId = $bindable(),
    onFilterSelectOptions,
    onFilterNumber,
    onFilterContains,
    onFilterCheckbox,
    onSortAsc,
    onSortDesc,
    onRemoveSort,
    onOpenColumnEditor,
    onDeleteColumn,
    onClose,
  }: Props = $props();

  function handleMenuClick(event: MouseEvent): void {
    // Stop propagation so clicks INSIDE the menu don't trip the
    // document-level "close on outside click" listener the parent
    // installed in its $effect.
    event.stopPropagation();
  }
</script>

{#if column}
  <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
  <div
    class="db-context-menu"
    style="left: {x}px; top: {y}px;"
    onclick={handleMenuClick}
  >
    {#if column.type !== 'checkbox'}
      {#if column.type === 'select' || column.type === 'multi_select'}
        <button class="dropdown-item" onclick={onFilterSelectOptions}>
          Filter options…
        </button>
      {:else if column.type === 'number'}
        <button class="dropdown-item" onclick={() => onFilterNumber('eq')}>Equal to…</button>
        <button class="dropdown-item" onclick={() => onFilterNumber('gt')}>Greater than…</button>
        <button class="dropdown-item" onclick={() => onFilterNumber('lt')}>Less than…</button>
      {:else}
        <button class="dropdown-item" onclick={onFilterContains}>Contains…</button>
      {/if}
    {/if}
    {#if column.type === 'checkbox'}
      <button class="dropdown-item" onclick={() => onFilterCheckbox('checked')}>Show Checked</button>
      <button class="dropdown-item" onclick={() => onFilterCheckbox('unchecked')}>Show Unchecked</button>
      <button class="dropdown-item" onclick={() => onFilterCheckbox('all')}>Show All</button>
    {/if}
    <div class="menu-separator"></div>
    <button class="dropdown-item" onclick={onSortAsc}>Sort Ascending</button>
    <button class="dropdown-item" onclick={onSortDesc}>Sort Descending</button>
    {#if isSorted}
      <button class="dropdown-item" onclick={onRemoveSort}>Remove Sort</button>
    {/if}
    <div class="menu-separator"></div>
    <button class="dropdown-item" onclick={onOpenColumnEditor}>Edit column…</button>
    {#if confirmDeleteColumnId === column.id}
      <button
        class="dropdown-item dropdown-item--danger"
        onclick={() => onDeleteColumn(column.id)}
      >Confirm Delete Column</button>
      <button
        class="dropdown-item"
        onclick={() => { confirmDeleteColumnId = null; }}
      >Cancel</button>
    {:else}
      <button
        class="dropdown-item dropdown-item--danger"
        onclick={() => { confirmDeleteColumnId = column.id; }}
      >Delete Column</button>
    {/if}
  </div>
  <div class="click-overlay" onclick={onClose}></div>
{/if}

<style>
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
</style>
