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

<style>
  .wikilink-menu__item-icon {
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    background: var(--color-surface-tertiary, #f3f4f6);
    font-size: 14px;
    font-weight: 600;
  }

  .wikilink-menu__item-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .wikilink-menu__item-label {
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .wikilink-menu__item-desc {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>