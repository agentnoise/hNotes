<script lang="ts">
  /**
   * DatabaseToolbar — the top strip above the table / kanban view.
   *
   * Shows the database name (click to rename), a Table/Kanban view
   * switcher, the Columns settings button, and the + New Row button.
   * Owns NOTHING that touches the database store directly — every
   * action is a callback, and the inline-rename state is bindable so
   * the parent's storeUpdateName flow stays in `DatabaseViewer`.
   */

  type DatabaseView = 'table' | 'kanban';

  interface Props {
    /** Display name for the title. Empty string when not yet loaded. */
    name: string;
    /** Currently-active view, drives the switcher's active class. */
    view: DatabaseView;
    /** Inline rename state — bindable so the parent's persistence
     *  effect runs as the user types and on commit. */
    editingName: boolean;
    /** The value of the rename input — bindable. */
    editNameValue: string;

    /** Click the name (when not editing) to enter rename mode. */
    onStartEditName: () => void;
    /** Blur from the input — parent decides whether to commit. */
    onBlurSaveName: () => void;
    /** Keydown on the input — parent handles Enter / Escape. */
    onNameKeydown: (e: KeyboardEvent) => void;
    /** Switch active view. */
    onSetView: (v: DatabaseView) => void;
    /** Open the column-editor modal. */
    onOpenColumnEditor: () => void;
    /** Append a blank row to the database. */
    onAddRow: () => void;
  }

  let {
    name,
    view,
    editingName = $bindable(),
    editNameValue = $bindable(),
    onStartEditName,
    onBlurSaveName,
    onNameKeydown,
    onSetView,
    onOpenColumnEditor,
    onAddRow,
  }: Props = $props();
</script>

<div class="db-toolbar">
  {#if editingName}
    <input
      class="db-name-input db-name-input--editing"
      type="text"
      bind:value={editNameValue}
      onkeydown={onNameKeydown}
      onblur={onBlurSaveName}
    />
  {:else}
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <span class="db-name" onclick={onStartEditName} title="Click to rename">
      {name}
    </span>
  {/if}
  <div class="db-toolbar-actions">
    <div class="db-view-switcher">
      <button
        class="db-view-tab"
        class:db-view-tab--active={view === 'table'}
        onclick={() => onSetView('table')}
      >Table</button>
      <button
        class="db-view-tab"
        class:db-view-tab--active={view === 'kanban'}
        onclick={() => onSetView('kanban')}
      >Kanban</button>
    </div>
    <button class="db-btn db-btn--small" onclick={onOpenColumnEditor} title="Manage columns">
      ⚙️ Columns
    </button>
    <button class="db-btn db-btn--add-row" onclick={onAddRow}>
      + New Row
    </button>
  </div>
</div>

<style>
  /* Styles below are scoped — class names match the pre-extraction
     parent so theme tokens still apply identically. */
  .db-toolbar {
    display: flex;
    align-items: center;
    padding: 8px 16px;
    border-bottom: 1px solid var(--color-db-border, #d1d5db);
    background: var(--color-surface-secondary, #f9fafb);
    flex-shrink: 0;
    gap: 12px;
    flex-wrap: wrap;
  }
  .db-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-left: auto;
  }
  .db-name {
    margin: 0;
    font-size: 1rem;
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
</style>
