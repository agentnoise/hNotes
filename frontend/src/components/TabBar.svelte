<script lang="ts">
  import {
    getOpenTabs,
    getActiveTab,
    switchTab,
    closeTab,
    tabName,
    tabKind,
  } from '@stores/tabs.svelte';
  import { findNodeByPath } from '@stores/fileTree.svelte';
  import { isIconColor, isIconGlyph } from '@constants/iconGlyphs';
  import type { IconColor, IconGlyph } from '@constants/iconGlyphs';

  import Tile from './Tile.svelte';
  import X from 'lucide-svelte/icons/x';

  /** Map a tab kind to the Lucide glyph used as its type-default. */
  const KIND_GLYPHS: Record<string, IconGlyph> = {
    note: 'file-text',
    database: 'database',
    whiteboard: 'image',
    diagram: 'git-fork',
    writtenNote: 'book',
    trash: 'trash-2',
  };

  /**
   * Resolve the tile color + glyph for a tab. Custom IconMeta on the underlying
   * FileNode wins; otherwise falls back to a neutral chip with the kind glyph.
   * The chip is shown even for uncustomized tabs so each tab has a visible icon
   * (unlike the tree where uncustomized files render chip-less).
   */
  function tabTile(path: string): { color: IconColor; glyph: IconGlyph } {
    const kind = tabKind(path);
    const defaultGlyph = KIND_GLYPHS[kind] ?? 'file-text';
    const node = findNodeByPath(path);
    const meta = node?.icon ?? null;
    const color: IconColor = isIconColor(meta?.color) ? meta.color : 'neutral';
    const glyph: IconGlyph = isIconGlyph(meta?.glyph) ? meta.glyph : defaultGlyph;
    return { color, glyph };
  }

  function handleClose(event: MouseEvent, path: string): void {
    event.stopPropagation();
    closeTab(path);
  }

  function handleMiddleClick(event: MouseEvent, path: string): void {
    if (event.button === 1) {
      event.preventDefault();
      closeTab(path);
    }
  }

  function handleTabKeydown(event: KeyboardEvent): void {
    const tabElements = document.querySelectorAll('[role="tab"][tabindex]');
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const focused = document.activeElement;
      const tabs = Array.from(tabElements);
      const idx = tabs.indexOf(focused as Element);
      if (idx === -1) return;
      const next = event.key === 'ArrowRight'
        ? tabs[(idx + 1) % tabs.length]
        : tabs[(idx - 1 + tabs.length) % tabs.length];
      (next as HTMLElement).focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      const first = tabElements[0] as HTMLElement;
      first?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      const last = tabElements[tabElements.length - 1] as HTMLElement;
      last?.focus();
    }
  }

  let tabs = $derived(getOpenTabs());
  let active = $derived(getActiveTab());
</script>

{#if tabs.length > 0}
  <div class="tab-bar" role="tablist" aria-label="Open tabs">
    {#each tabs as tabPath (tabPath)}
      {@const t = tabTile(tabPath)}
      <button
        class="tab"
        class:active={tabPath === active}
        role="tab"
        aria-selected={tabPath === active}
        tabindex={tabPath === active ? 0 : -1}
        title={tabName(tabPath)}
        onclick={() => switchTab(tabPath)}
        onkeyup={(e) => handleTabKeydown(e)}
        onmouseup={(e) => handleMiddleClick(e, tabPath)}
      >
        <Tile color={t.color} glyph={t.glyph} size="tab" />
        <span class="tab-name">{tabName(tabPath)}</span>
        <span
          class="tab-close"
          role="button"
          tabindex="-1"
          aria-label="Close tab"
          onclick={(e) => handleClose(e, tabPath)}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClose(e as unknown as MouseEvent, tabPath); } }}
        >
          <X size={13} strokeWidth={2} />
        </span>
      </button>
    {/each}
  </div>
{:else}
  <div class="tab-bar tab-bar-empty" role="tablist" aria-label="No open tabs"></div>
{/if}

<style>
  .tab-bar {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    min-height: 36px;
    max-height: 36px;
    background: var(--color-surface-secondary);
    border-bottom: 1px solid var(--color-border-primary);
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
    flex-shrink: 0;
  }

  .tab-bar-empty {
    min-height: 0;
    max-height: 0;
    border-bottom: none;
    overflow: hidden;
  }

  .tab {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    min-width: 0;
    max-width: 180px;
    border: none;
    border-right: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    color: var(--color-text-secondary);
    font-size: 13px;
    font-family: var(--font-sans);
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    position: relative;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .tab:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .tab.active {
    background: var(--color-surface-active);
    color: var(--color-text-primary);
  }

  .tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }

  .tab-close {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: var(--border-radius-sm, 4px);
    color: var(--color-text-tertiary);
    flex-shrink: 0;
    transition: background 0.1s ease, color 0.1s ease;
  }

  .tab-close:hover {
    background: var(--color-surface-hover-strong);
    color: var(--color-text-primary);
  }
</style>
