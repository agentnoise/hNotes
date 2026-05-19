<script lang="ts">
  import {
    getOpenTabs,
    getActiveTab,
    switchTab,
    closeTab,
    tabName,
    tabKind,
  } from '@stores/tabs.svelte';

  import { KIND_ICONS } from '@constants/tabKinds';

  function getTabIcon(path: string): string {
    return KIND_ICONS[tabKind(path)] ?? '📄';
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
        <span class="tab-icon">{getTabIcon(tabPath)}</span>
        <span class="tab-name">{tabName(tabPath)}</span>
        <span
          class="tab-close"
          role="button"
          tabindex="-1"
          aria-label="Close tab"
          onclick={(e) => handleClose(e, tabPath)}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClose(e as unknown as MouseEvent, tabPath); } }}
        >&times;</span>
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
    background: var(--color-surface-secondary, #f9fafb);
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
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
    gap: 4px;
    padding: 0 12px;
    min-width: 0;
    max-width: 180px;
    border: none;
    border-right: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
    color: var(--color-text-secondary, #6b7280);
    font-size: 13px;
    font-family: var(--font-sans);
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    position: relative;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .tab:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .tab.active {
    background: var(--color-surface-active, #eff6ff);
    color: var(--color-text-primary, #374151);
  }

  .tab-icon {
    flex-shrink: 0;
    font-size: 14px;
    line-height: 1;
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
    font-size: 16px;
    line-height: 1;
    color: var(--color-text-tertiary, #9ca3af);
    flex-shrink: 0;
    transition: background 0.1s ease, color 0.1s ease;
  }

  .tab-close:hover {
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
    color: var(--color-text-primary, #374151);
  }
</style>