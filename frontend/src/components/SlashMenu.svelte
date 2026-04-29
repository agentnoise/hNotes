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

<style>
  .slash-menu__item-icon {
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

  .slash-menu__item-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .slash-menu__item-label {
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .slash-menu__item-desc {
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>