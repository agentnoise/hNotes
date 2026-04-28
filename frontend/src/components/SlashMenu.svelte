<script lang="ts">
  import {
    getIsOpen,
    getItems,
    getSelectedIndex,
    getDecorationNode,
    executeByIndex,
    setSelectedIndex,
    closeMenu,
  } from '@stores/slashMenu.svelte';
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
  menuClassPrefix="slash"
  ariaLabel="Slash commands"
  emptyMessage="No matching commands"
  onSelectByIndex={executeByIndex}
  onHoverIndex={setSelectedIndex}
  onClose={closeMenu}
  itemId={(_item, index) => `slash-menu-item-${index}`}
>
  {#snippet renderItem(item, _index)}
    <span class="slash-menu__item-icon">{item.icon}</span>
    <span class="slash-menu__item-text">
      <span class="slash-menu__item-label">{item.label}</span>
      <span class="slash-menu__item-desc">{item.description}</span>
    </span>
  {/snippet}
</FloatingMenu>