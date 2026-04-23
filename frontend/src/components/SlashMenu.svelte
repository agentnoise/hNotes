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

  // Scroll selected item into view when selectedIndex changes (Bug 12 fix)
  $effect(() => {
    if (isOpen && selectedIndex >= 0) {
      // Use requestAnimationFrame to ensure the selected class is applied before scrolling
      requestAnimationFrame(() => {
        const selected = document.querySelector('.slash-menu__item--selected');
        if (selected) {
          selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
    }
  });

  // Recalculate position when the menu opens or the decoration node changes
  $effect(() => {
    if (isOpen && decorationNode) {
      const rect = decorationNode.getBoundingClientRect();
      // Position the menu below the `/` trigger, offset by a few pixels
      menuX = rect.left;
      menuY = rect.bottom + 4;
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
    if (target.closest('.slash-menu')) return;
    if (isOpen) {
      closeMenu();
    }
  }

  // Listen for clicks outside the menu when it is open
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
    class="slash-menu"
    role="listbox"
    aria-label="Slash commands"
    aria-activedescendant={selectedIndex >= 0 ? `slash-menu-item-${selectedIndex}` : undefined}
    style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: 50;"
  >
    <div class="slash-menu__items">
      {#each items as item, index}
        <button
          id="slash-menu-item-{index}"
          class="slash-menu__item"
          class:slash-menu__item--selected={index === selectedIndex}
          role="option"
          aria-selected={index === selectedIndex}
          onmouseenter={() => setSelectedIndex(index)}
          onclick={() => executeByIndex(index)}
        >
          <span class="slash-menu__item-icon">{item.icon}</span>
          <span class="slash-menu__item-text">
            <span class="slash-menu__item-label">{item.label}</span>
            <span class="slash-menu__item-desc">{item.description}</span>
          </span>
        </button>
      {/each}
    </div>
  </div>
{/if}

{#if isOpen && positionCalculated && items.length === 0}
  <div
    class="slash-menu slash-menu--empty"
    role="listbox"
    aria-label="Slash commands"
    style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: 50;"
  >
    <div class="slash-menu__empty">No matching commands</div>
  </div>
{/if}

<style>
  .slash-menu {
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 8px;
    box-shadow: var(--shadow-md, 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1));
    max-height: 320px;
    min-width: 240px;
    overflow-y: auto;
    padding: 4px;
  }

  .slash-menu__items {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .slash-menu__item {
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

  .slash-menu__item:hover,
  .slash-menu__item--selected {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .slash-menu__item--selected {
    outline: 2px solid var(--color-interactive, #3b82f6);
    outline-offset: -2px;
  }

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

  .slash-menu__empty {
    padding: 12px 16px;
    color: var(--color-text-secondary, #6b7280);
    font-size: 14px;
    text-align: center;
  }

  .slash-menu--empty {
    min-width: 200px;
  }
</style>
