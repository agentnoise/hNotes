<script lang="ts">
  /**
   * CellEditorCheckbox — toggle checkbox for database checkbox cells.
   * Click toggles the value immediately (no edit mode needed).
   */
  import type { ColumnDef } from '@app-types/index';

  interface Props {
    value: unknown;
    /** @deprecated Not used in checkbox editor, but required by shared interface */
    column: ColumnDef;
    onSave: (value: boolean) => void;
  }

  let { value, column: _column, onSave }: Props = $props();

  const checked = $derived(!!value);

  function toggle(): void {
    onSave(!checked);
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle();
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
<span class="db-checkbox-wrapper" onclick={toggle} onkeydown={handleKeydown} role="checkbox" aria-checked={checked} tabindex="0">
  <span class="db-checkbox" class:db-checkbox--checked={checked}>
    {#if checked}
      <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M2.5 6L5 8.5L9.5 3.5" />
      </svg>
    {/if}
  </span>
</span>

<style>
  .db-checkbox-wrapper {
    display: inline-flex;
    align-items: center;
    cursor: pointer;
    padding: 2px;
  }

  .db-checkbox {
    width: 16px;
    height: 16px;
    border-radius: var(--border-radius-sm);
    border: 2px solid var(--color-db-checkbox-border, #6366f1);
    background: var(--color-surface-primary, #ffffff);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s ease;
  }

  .db-checkbox--checked {
    background: var(--color-db-checkbox-bg, #6366f1);
    color: var(--color-text-inverse, #ffffff);
  }
</style>