<script lang="ts">
  import {
    getIsOpen,
    getItems,
    getSelectedIndex,
    getDecorationNode,
    executeByIndex,
    setSelectedIndex,
    closeMenu,
  } from '@stores/wikilinkMenu.svelte';
  import FloatingMenu from './FloatingMenu.svelte';

  const isOpen = $derived(getIsOpen());
  const items = $derived(getItems());
  const selectedIndex = $derived(getSelectedIndex());
  const decorationNode = $derived(getDecorationNode());
</script>

<FloatingMenu
  isOpen={isOpen}
  items={items}
  selectedIndex={selectedIndex}
  decorationNode={decorationNode}
  menuClassPrefix="wikilink"
  ariaLabel="Link to note"
  emptyMessage="No matching notes"
  onSelectByIndex={executeByIndex}
  onHoverIndex={setSelectedIndex}
  onClose={closeMenu}
  itemId={(_item, index) => `wikilink-menu-item-${index}`}
>
  {#snippet renderItem(item, _index)}
    <span class="wikilink-menu__item-icon">📄</span>
    <span class="wikilink-menu__item-text">
      <span class="wikilink-menu__item-label">{item.name}</span>
      <span class="wikilink-menu__item-desc">{item.path}</span>
    </span>
  {/snippet}
</FloatingMenu>