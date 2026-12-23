<script lang="ts">
  /** SlashInsertMenu — the Insert menu opened by typing "/" in a note. The
   *  counterpart of SlashMenu (Classic), over the same store. */
  import {
    closeMenu,
    executeByIndex,
    getDecorationNode,
    getIsOpen,
    getItems,
    getSelectedIndex,
    setSelectedIndex,
  } from '@stores/slashMenu.svelte';
  import InsertMenu from '@components/notebook/InsertMenu.svelte';
  import type { InsertItem } from '@utils/insertMenu';
</script>

{#if getIsOpen()}
  <InsertMenu
    items={getItems() as InsertItem[]}
    selected={getSelectedIndex()}
    anchor={getDecorationNode()}
    onPick={executeByIndex}
    onHover={setSelectedIndex}
    onClose={closeMenu}
  />
{/if}
