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

  /** Menu position coordinates */
  let menuX = $state(0);
  let menuY = $state(0);

  /** Whether the menu position has been calculated */
  let positionCalculated = $state(false);

  // Reactive derived values from store
  const isOpen = $derived(getIsOpen());
  const items = $derived(getItems());
  const selectedIndex = $derived(getSelectedIndex());
  const decorationNode = $derived(getDecorationNode());

  // Recalculate position when the menu opens or the decoration node changes
  $effect(() => {
    if (isOpen && decorationNode) {
      const rect = decorationNode.getBoundingClientRect();
      // Position the menu below the `[[` trigger, offset by a few pixels
      let x = rect.left;
      let y = rect.bottom + 4;

      // Clamp to viewport bounds (menu min-width: 240px + padding, max-height: 320px)
      const menuWidth = 260;
      const menuHeight = 320;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      if (x + menuWidth > viewportWidth) {
        x = Math.max(0, viewportWidth - menuWidth);
      }
      if (y + menuHeight > viewportHeight) {
        y = Math.max(0, rect.top - menuHeight - 4);
      }

      menuX = x;
      menuY = y;
      positionCalculated = true;
    } else if (isOpen && !decorationNode) {
      // Fallback: position at cursor (center of viewport as approximation)
      menuX = window.innerWidth / 2 - 150;
      menuY = window.innerHeight / 2 - 100;
      positionCalculated = true;
    } else {
      positionCalculated = false;
    }
  });

  /** Handle click outside the menu to dismiss it */
  function handleClickOutside(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    // Don't close if clicking inside the menu
    if (target.closest('.wikilink-menu')) return;
    if (isOpen) {
      closeMenu();
    }
  }

  // Listen for clicks outside the menu when it's open
  $effect(() => {
    if (isOpen) {
      // Use a small delay to avoid immediately closing on the same click that opened it
      const timer = setTimeout(() => {
        document.addEventListener('mousedown', handleClickOutside);
      }, 0);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  });
</script>

{#if isOpen && positionCalculated && items.length > 0}
  <div
    class="wikilink-menu"
    role="listbox"
    aria-label="Link to note"
    style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: 50;"
  >
    <div class="wikilink-menu__items">
      {#each items as item, index}
        <button
          class="wikilink-menu__item"
          class:wikilink-menu__item--selected={index === selectedIndex}
          role="option"
          aria-selected={index === selectedIndex}
          onmouseenter={() => setSelectedIndex(index)}
          onclick={() => executeByIndex(index)}
        >
          <span class="wikilink-menu__item-icon">📄</span>
          <span class="wikilink-menu__item-text">
            <span class="wikilink-menu__item-label">{item.name}</span>
            <span class="wikilink-menu__item-desc">{item.path}</span>
          </span>
        </button>
      {/each}
    </div>
  </div>
{/if}

{#if isOpen && positionCalculated && items.length === 0}
  <div
    class="wikilink-menu wikilink-menu--empty"
    role="listbox"
    aria-label="Link to note"
    style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: 50;"
  >
    <div class="wikilink-menu__empty">No matching notes</div>
  </div>
{/if}

<style>
  .wikilink-menu {
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 8px;
    box-shadow: var(--shadow-md, 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1));
    max-height: 320px;
    min-width: 240px;
    overflow-y: auto;
    padding: 4px;
  }

  .wikilink-menu__items {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .wikilink-menu__item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    font-size: 14px;
    text-align: left;
    width: 100%;
    transition: background-color 0.1s ease;
  }

  .wikilink-menu__item:hover,
  .wikilink-menu__item--selected {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .wikilink-menu__item--selected {
    outline: 2px solid var(--color-interactive, #3b82f6);
    outline-offset: -2px;
  }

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

  .wikilink-menu__empty {
    padding: 12px 16px;
    color: var(--color-text-secondary, #6b7280);
    font-size: 14px;
    text-align: center;
  }

  .wikilink-menu--empty {
    min-width: 200px;
  }
</style>
