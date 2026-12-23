<script lang="ts">
  /**
   * InsertMenu — what can be put into a note, in groups. Only draws the menu:
   * the caller holds the list and the keys (the editor for "/", WritingTools
   * for the Insert button).
   */
  import { inGroups, insertColumns, type InsertItem } from '@utils/insertMenu';
  import { beside } from '@utils/popover';

  interface Props {
    items: InsertItem[];
    selected: number;
    /** What the menu opens beside. */
    anchor: Element | null;
    onPick: (index: number) => void;
    onHover: (index: number) => void;
    onClose: () => void;
  }
  let { items, selected, anchor, onPick, onHover, onClose }: Props = $props();

  let el: HTMLElement | null = $state(null);

  $effect(() => {
    void items;
    el?.querySelector(`#insert-${selected}`)?.scrollIntoView({ block: 'nearest' });
  });

  $effect(() => {
    function onPointerDown(e: PointerEvent): void {
      const target = e.target as Node;
      if (!el?.contains(target) && !anchor?.contains(target)) onClose();
    }
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  });
</script>

<div
  bind:this={el}
  use:beside={anchor}
  class="insert-menu"
  role="listbox"
  aria-label="Insert"
  tabindex="-1"
  style:--columns={insertColumns()}
>
  {#each inGroups(items) as group (group.name)}
    <div role="group" aria-label={group.name}>
      <div class="insert-menu__group" aria-hidden="true">{group.name}</div>
      <div class="insert-menu__items">
        {#each group.items as { item, index } (item.id)}
          <!-- The press is stopped so the editor keeps its focus and caret. -->
          <button
            type="button"
            id="insert-{index}"
            class="insert-menu__item"
            class:insert-menu__item--selected={index === selected}
            role="option"
            aria-selected={index === selected}
            tabindex="-1"
            title={item.description}
            onpointerdown={(e) => e.preventDefault()}
            onmousedown={(e) => e.preventDefault()}
            onmouseenter={() => onHover(index)}
            onclick={() => onPick(index)}>{item.label}</button
          >
        {/each}
      </div>
    </div>
  {:else}
    <p class="insert-menu__empty">Nothing by that name</p>
  {/each}
</div>

<style>
  .insert-menu {
    position: fixed;
    z-index: var(--z-index-dropdown);
    box-sizing: border-box;
    width: min(440px, calc(100vw - 12px));
    max-height: min(560px, 72dvh);
    overflow: auto;
    padding: 12px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    box-shadow: var(--shadow-dropdown);
    font-family: var(--font-ui);
    font-size: 16px;
    line-height: 1.3;
  }

  .insert-menu:focus {
    outline: none;
  }

  .insert-menu__group {
    padding: 4px 8px 2px;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .insert-menu__items {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    margin-bottom: 8px;
  }

  .insert-menu__item {
    min-height: 32px;
    padding: 5px 8px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 16px;
    font-weight: 700;
    line-height: 1.2;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .insert-menu__item--selected {
    background: var(--color-surface-active);
  }

  .insert-menu__empty {
    margin: 0;
    padding: 4px 8px;
    color: var(--color-text-secondary);
  }

  @media (hover: none) {
    .insert-menu__item {
      min-height: 42px;
    }
  }
</style>
