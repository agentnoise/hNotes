<script lang="ts">
  import Settings from 'lucide-svelte/icons/settings';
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
    <h1 class="db-name" onclick={onStartEditName} title="Click to rename">
      {name}
    </h1>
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
      <Settings size={13} strokeWidth={1.75} /> Columns
    </button>
    <button class="db-btn db-btn--add-row" onclick={onAddRow}>
      + New Row
    </button>
  </div>
</div>

<style>
  /* Almanac §7 `.dbtop` — header strip above the table/kanban view. */
  .db-toolbar {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px 24px 14px;
    border-bottom: 1px solid var(--color-border-strong);
    background: var(--color-surface-primary);
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .db-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-left: auto;
  }
  /* Title — Newsreader 30/600 (spec §7 `.dbtop h1`). */
  .db-name {
    margin: 0;
    font-family: var(--font-disp);
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--color-text-heading);
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 0;
    transition: background 0.15s ease;
  }
  .db-name:hover {
    background: var(--color-surface-hover);
  }
  .db-name-input {
    font-family: var(--font-disp);
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.01em;
    padding: 2px 6px;
    border: 1px solid var(--color-border-focus);
    border-radius: 0;
    color: var(--color-text-heading);
    background: var(--color-db-name-input-bg);
    outline: none;
    min-width: 100px;
  }
  /* Segmented toggle — bordered, active = ink fill (spec §7 `.seg`). */
  .db-view-switcher {
    display: flex;
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    overflow: hidden;
  }
  .db-view-tab {
    padding: 6px 14px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    border: none;
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .db-view-tab + .db-view-tab {
    border-left: 1px solid var(--color-border-strong);
  }
  .db-view-tab--active {
    background: var(--color-text-primary);
    color: var(--color-surface-primary);
  }
  .db-view-tab:hover:not(.db-view-tab--active) {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }
  /* Buttons — zero radius. Add-row is accent red (spec §7). */
  .db-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 12px;
    border: 1px solid var(--color-db-border);
    border-radius: 0;
    background: var(--color-db-add-btn-bg);
    color: var(--color-db-add-btn-text);
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }
  .db-btn:hover {
    background: var(--color-db-add-btn-hover);
  }
  .db-btn--small {
    padding: 4px 10px;
  }
  .db-btn--add-row {
    color: var(--color-interactive);
    border-color: var(--color-border-strong);
    background: transparent;
  }
  .db-btn--add-row:hover {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }
</style>
