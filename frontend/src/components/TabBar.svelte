<script lang="ts">
  import {
    getOpenTabs,
    getActiveTab,
    switchTab,
    closeTab,
    tabName,
    getPreviewTab,
    keepTab,
  } from '@stores/tabs.svelte';
  import X from 'lucide-svelte/icons/x';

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
      const next =
        event.key === 'ArrowRight'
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
  let preview = $derived(getPreviewTab());
</script>

{#if tabs.length > 0}
  <div class="tab-bar" role="tablist" aria-label="Open tabs">
    {#each tabs as tabPath (tabPath)}
      <button
        class="tab"
        class:active={tabPath === active}
        class:preview={tabPath === preview}
        role="tab"
        aria-selected={tabPath === active}
        tabindex={tabPath === active ? 0 : -1}
        title={tabPath === preview ? `${tabName(tabPath)} (preview: edit or double-click to keep)` : tabName(tabPath)}
        onclick={() => switchTab(tabPath)}
        ondblclick={() => keepTab(tabPath)}
        onkeyup={(e) => handleTabKeydown(e)}
        onmouseup={(e) => handleMiddleClick(e, tabPath)}
      >
        <span class="tab-name">{tabName(tabPath)}</span>
        <span
          class="tab-close"
          role="button"
          tabindex="-1"
          aria-label="Close tab"
          onclick={(e) => handleClose(e, tabPath)}
          onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleClose(e as unknown as MouseEvent, tabPath);
            }
          }}
        >
          <X size={12} strokeWidth={2} />
        </span>
      </button>
    {/each}
  </div>
{:else}
  <div class="tab-bar tab-bar-empty" role="tablist" aria-label="No open tabs"></div>
{/if}

<style>
  /* Almanac §4 tab strip — 42px, transparent surface, 0 22px padding,
     1px strong bottom rule. Tabs are ui 13px sentence-case labels (calmer
     to scan than the original 12/.13em uppercase) separated by 1px hair
     border-right rules. The preview tab's label is italic. Active = accent red text
     + 2px red bottom underline flush to the strip's bottom (no bg
     fill, no rounded corners). First tab has no left padding so its
     label aligns flush with the strip's left edge. */
  .tab-bar {
    display: flex;
    flex-direction: row;
    align-items: center;
    min-height: 42px;
    max-height: 42px;
    padding: 0 22px;
    gap: 0;
    background: transparent;
    border-bottom: 1px solid var(--color-border-strong);
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
    flex-shrink: 0;
  }

  .tab-bar-empty {
    min-height: 0;
    max-height: 0;
    padding: 0;
    border-bottom: none;
    overflow: hidden;
  }

  .tab {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 16px;
    height: 100%;
    border: none;
    background: transparent;
    color: var(--color-text-tertiary);
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    position: relative;
    border-right: 1px solid var(--color-border-primary);
    transition: color 0.12s ease;
  }

  .tab:first-child {
    padding-left: 0;
    border-left: none;
  }

  .tab:last-child {
    border-right: none;
  }

  .tab:hover {
    color: var(--color-text-secondary);
  }

  .tab.active {
    color: var(--color-interactive);
  }

  .tab.preview .tab-name {
    font-style: italic;
  }

  .tab.active::after {
    content: '';
    position: absolute;
    left: 16px;
    right: 16px;
    bottom: -1px;
    height: 2px;
    background: var(--color-interactive);
  }

  /* First tab's underline starts flush at the strip's left edge. */
  .tab:first-child.active::after {
    left: 0;
  }

  .tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .tab-close {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    opacity: 0.5;
    color: inherit;
    transition: opacity 0.12s ease;
  }

  .tab-close :global(svg) {
    width: 12px;
    height: 12px;
  }

  .tab-close:hover {
    opacity: 1;
  }
</style>
