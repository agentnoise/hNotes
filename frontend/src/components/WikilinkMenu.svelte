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
  import FileText from 'lucide-svelte/icons/file-text';
  import DatabaseIcon from 'lucide-svelte/icons/database';
  import ImageIcon from 'lucide-svelte/icons/image';
  import GitForkIcon from 'lucide-svelte/icons/git-fork';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const KIND_GLYPHS: Record<string, any> = {
    note: FileText,
    database: DatabaseIcon,
    whiteboard: ImageIcon,
    diagram: GitForkIcon,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function getItemIcon(kind: string): any {
    return KIND_GLYPHS[kind] ?? FileText;
  }

  let menuX = $state(0);
  let menuY = $state(0);
  let positionCalculated = $state(false);

  const isOpen = $derived(getIsOpen());
  const items = $derived(getItems());
  const selectedIndex = $derived(getSelectedIndex());
  const decorationNode = $derived(getDecorationNode());

  const MENU_MIN_WIDTH = 240;
  const MENU_MAX_HEIGHT = 320;
  const MENU_PADDING = 20;

  $effect(() => {
    if (isOpen && selectedIndex >= 0) {
      requestAnimationFrame(() => {
        const selected = document.querySelector('.wikilink-menu__item--selected');
        if (selected) {
          selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
    }
  });

  $effect(() => {
    if (isOpen && decorationNode) {
      const rect = decorationNode.getBoundingClientRect();
      let x = rect.left;
      let y = rect.bottom + 4;

      const estimatedWidth = MENU_MIN_WIDTH + MENU_PADDING;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      if (x + estimatedWidth > viewportWidth) {
        x = Math.max(0, viewportWidth - estimatedWidth);
      }
      if (y + MENU_MAX_HEIGHT > viewportHeight) {
        y = Math.max(0, rect.top - MENU_MAX_HEIGHT - 4);
      }

      menuX = x;
      menuY = y;
      positionCalculated = true;
    } else if (isOpen && !decorationNode) {
      menuX = window.innerWidth / 2 - 150;
      menuY = window.innerHeight / 2 - 100;
      positionCalculated = true;
    } else {
      positionCalculated = false;
    }
  });

  function handleClickOutside(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (target.closest('.wikilink-menu')) return;
    if (isOpen) {
      closeMenu();
    }
  }

  $effect(() => {
    if (isOpen) {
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
    aria-label="Link to item"
    aria-activedescendant={selectedIndex >= 0 ? `wikilink-menu-item-${selectedIndex}` : undefined}
    style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: var(--z-index-dropdown);"
  >
    <div class="wikilink-menu__items">
      {#each items as item, index}
        <button
          id="wikilink-menu-item-{index}"
          class="wikilink-menu__item"
          class:wikilink-menu__item--selected={index === selectedIndex}
          role="option"
          aria-selected={index === selectedIndex}
          onmouseenter={() => setSelectedIndex(index)}
          onclick={() => executeByIndex(index)}
        >
          <span class="wikilink-menu__item-icon">
            <svelte:component this={getItemIcon(item.kind)} size={14} strokeWidth={1.75} />
          </span>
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
    aria-label="Link to item"
    style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: var(--z-index-dropdown);"
  >
    <div class="wikilink-menu__empty">No matching items</div>
  </div>
{/if}

<style>
  .wikilink-menu {
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-md);
    max-height: 320px;
    min-width: 240px;
    overflow-y: auto;
    padding: 4px;
    outline: none;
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
    border-radius: var(--border-radius-md);
    background: transparent;
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 14px;
    text-align: left;
    width: 100%;
    transition: background-color 0.1s ease;
  }

  .wikilink-menu__item:hover,
  .wikilink-menu__item--selected {
    background: var(--color-surface-hover);
  }

  .wikilink-menu__item--selected {
    outline: 2px solid var(--color-interactive);
    outline-offset: -2px;
  }

  .wikilink-menu__item-icon {
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-tertiary);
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
    color: var(--color-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .wikilink-menu__empty {
    padding: 12px 16px;
    color: var(--color-text-secondary);
    font-size: 14px;
    text-align: center;
  }

  .wikilink-menu--empty {
    min-width: 200px;
  }
</style>
