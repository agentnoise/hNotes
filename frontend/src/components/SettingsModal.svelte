<script lang="ts">
  /**
   * SettingsModal — extensible settings container using Modal.svelte as base.
   *
   * Layout: left sidebar (section list) + right content area.
   * Sections are registered via the settings store registry.
   */
  import Modal from '@components/Modal.svelte';
  import type { Component } from 'svelte';
  import {
    getRegistry,
    getActiveSection,
    setActiveSection,
    loadActiveSection,
  } from '@stores/settings.svelte';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
  }

  let { isOpen, onClose }: Props = $props();

  /** Dynamically resolved component for the active section */
  let activeComponent = $state<Component | null>(null);

  $effect(() => {
    if (isOpen) {
      loadActiveSection();
      resolveActiveComponent();
    }
  });

  async function resolveActiveComponent(): Promise<void> {
    const section = getRegistry().find((s) => s.id === getActiveSection());
    if (section) {
      const mod = await section.component();
      activeComponent = mod.default;
    } else {
      activeComponent = null;
    }
  }

  function handleSectionClick(id: string): void {
    setActiveSection(id);
    resolveActiveComponent();
  }

  function handleTabKeydown(event: KeyboardEvent, sectionId: string): void {
    const ids = getRegistry().map((s) => s.id);
    const idx = ids.indexOf(sectionId);
    let nextIdx = idx;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      nextIdx = (idx + 1) % ids.length;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      nextIdx = (idx - 1 + ids.length) % ids.length;
    } else if (event.key === 'Home') {
      event.preventDefault();
      nextIdx = 0;
    } else if (event.key === 'End') {
      event.preventDefault();
      nextIdx = ids.length - 1;
    }
    if (nextIdx !== idx && ids.length > 0) {
      setActiveSection(ids[nextIdx]);
      resolveActiveComponent();
      document.getElementById(`settings-tab-${ids[nextIdx]}`)?.focus();
    }
  }
</script>

<Modal isOpen={isOpen} onClose={onClose} titleId="settings-modal-title" dialogClass="settings-modal">
  <div class="settings-modal-layout">
    <h2 id="settings-modal-title" class="visually-hidden">Settings</h2>
    <div class="settings-sidebar" role="tablist" aria-label="Settings sections">
      {#each getRegistry() as section (section.id)}
        <button
          class="settings-sidebar-item"
          class:active={getActiveSection() === section.id}
          onclick={() => handleSectionClick(section.id)}
          onkeydown={(event) => handleTabKeydown(event, section.id)}
          role="tab"
          aria-selected={getActiveSection() === section.id}
          aria-controls="settings-section-panel"
          id="settings-tab-{section.id}"
        >
          <span class="section-icon">{section.icon}</span>
          <span class="section-label">{section.label}</span>
        </button>
      {/each}
    </div>
    <div
      class="settings-content"
      role="tabpanel"
      id="settings-section-panel"
      aria-labelledby="settings-tab-{getActiveSection()}"
    >
      {#if activeComponent}
        <svelte:component this={activeComponent} />
      {:else}
        <div class="settings-empty">No section selected</div>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .settings-modal-layout {
    display: flex;
    width: 960px;
    max-width: 95vw;
    min-height: 600px;
    max-height: 90vh;
    overflow: hidden;
    border-radius: var(--modal-radius);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }

  .settings-sidebar {
    width: 180px;
    flex-shrink: 0;
    border-right: 1px solid var(--color-border-primary, #e5e7eb);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-y: auto;
    background: var(--color-surface-secondary, #f9fafb);
  }

  .settings-sidebar-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: none;
    border-radius: var(--border-radius-md);
    background: none;
    cursor: pointer;
    font-size: 13px;
    color: var(--color-text-secondary, #6b7280);
    text-align: left;
    transition: background 0.1s ease;
  }

  .settings-sidebar-item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .settings-sidebar-item.active {
    background: var(--color-surface-active, #eff6ff);
    color: var(--color-text-primary, #374151);
    font-weight: 500;
  }

  .section-icon {
    font-size: 14px;
    line-height: 1;
    flex-shrink: 0;
  }

  .section-label {
    line-height: 1;
  }

  .settings-content {
    flex: 1;
    padding: 24px;
    overflow-y: auto;
  }

  .settings-empty {
    font-size: 14px;
    color: var(--color-text-tertiary, #9ca3af);
    font-style: italic;
  }

  :global(.modal-dialog.settings-modal) {
    padding: 0;
    max-width: none;
    width: auto;
    background: transparent;
    box-shadow: none;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>
