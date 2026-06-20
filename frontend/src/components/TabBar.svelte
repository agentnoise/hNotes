<script lang="ts">
  import {
    getOpenTabs,
    getActiveTab,
    switchTab,
    closeTab,
    tabName,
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
          <X size={13} strokeWidth={2} />
        </span>
      </button>
    {/each}
  </div>
{:else}
  <div class="tab-bar tab-bar-empty" role="tablist" aria-label="No open tabs"></div>
{/if}

<style>
  /* Editorial tab strip — literal port of the mockup .tabs/.tab rules.
     Strip sits on the dark sidebar surface; the active tab "punches
     through" to the page (canvas) color with a top accent bar. */
  .tab-bar {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    min-height: 42px;
    max-height: 42px;
    padding-left: 10px;
    gap: 2px;
    background: var(--color-surface-sidebar);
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
    gap: 9px;
    padding: 0 16px;
    align-self: flex-end;
    height: 33px;
    border: none;
    background: transparent;
    /* Inactive labels: use the mid (secondary) tier rather than tertiary.
       Tertiary sat too close to the sidebar surface in dark themes; the
       active tab still reads as different via primary text + surface
       punch-through + the top accent bar. */
    color: var(--color-text-secondary);
    font-family: var(--font-ui);
    font-size: 13px;
    cursor: pointer;
    white-space: nowrap;
    position: relative;
    border-radius: 7px 7px 0 0;
    transition: color 0.12s ease;
  }

  .tab:hover {
    color: var(--color-text-primary);
  }

  .tab.active {
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }

  .tab.active::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 2px;
    background: var(--color-interactive);
    border-radius: 2px 2px 0 0;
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
    opacity: 0.4;
    color: inherit;
    transition: opacity 0.12s ease;
  }

  .tab-close :global(svg) {
    width: 13px;
    height: 13px;
  }

  .tab-close:hover {
    opacity: 1;
  }
</style>
