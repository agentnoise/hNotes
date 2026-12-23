<script lang="ts">
  /**
   * DatabaseRowMenu — the right-click menu of a table row or board card.
   */
  interface Props {
    /** Where the click was. */
    x: number;
    y: number;
    /** How many rows it would delete. */
    count: number;
    /** Leaves out "Open" when there is nowhere to open it. */
    onOpen?: () => void;
    onDelete: () => void;
    onClose: () => void;
  }

  let { x, y, count, onOpen, onDelete, onClose }: Props = $props();

  const WIDTH = 160;
  const HEIGHT = 88;
  const left = $derived(Math.max(0, Math.min(x, window.innerWidth - WIDTH - 4)));
  const top = $derived(Math.max(0, Math.min(y, window.innerHeight - HEIGHT - 4)));
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onClose(); }} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="click-overlay"
  onclick={onClose}
  oncontextmenu={(e) => { e.preventDefault(); onClose(); }}
></div>
<div class="dropdown-menu row-menu" role="menu" style="left: {left}px; top: {top}px; min-width: {WIDTH}px;">
  {#if onOpen}<button class="dropdown-item" role="menuitem" onclick={onOpen}>Open</button>{/if}
  <button class="dropdown-item row-menu-delete" role="menuitem" onclick={onDelete}>
    {count === 1 ? 'Delete row' : `Delete ${count} rows`}
  </button>
</div>

<style>
  .row-menu {
    position: fixed;
  }
  .row-menu-delete {
    color: var(--color-danger-bright);
  }
</style>
