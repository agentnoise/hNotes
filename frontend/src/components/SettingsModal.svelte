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

  const sections = $derived(getRegistry().filter((s) => !s.notebookOnly));

  /** Dynamically resolved component for the active section */
  let activeComponent = $state<Component | null>(null);

  $effect(() => {
    if (isOpen) {
      loadActiveSection();
      // The last one may be a section only Notebook has.
      if (!sections.some((s) => s.id === getActiveSection()) && sections[0]) setActiveSection(sections[0].id);
      resolveActiveComponent();
    }
  });

  async function resolveActiveComponent(): Promise<void> {
    const section = sections.find((s) => s.id === getActiveSection());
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
    const ids = sections.map((s) => s.id);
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
      {#each sections as section (section.id)}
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
          <span class="section-icon">
            <svelte:component this={section.icon} size={15} strokeWidth={1.75} />
          </span>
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
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-strong);
    box-shadow: var(--shadow-modal);
  }

  .settings-sidebar {
    width: 180px;
    flex-shrink: 0;
    border-right: 1px solid var(--color-border-primary);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-y: auto;
    background: var(--color-surface-secondary);
  }

  .settings-sidebar-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: none;
    border-radius: 0;
    background: none;
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
    text-align: left;
    transition: background 0.1s ease, color 0.1s ease;
  }

  .settings-sidebar-item:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .settings-sidebar-item.active {
    color: var(--color-interactive);
    font-weight: 700;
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
    font-family: var(--font-read);
    font-size: 15px;
    color: var(--color-text-tertiary);
    font-style: italic;
  }

  :global(.modal-dialog.settings-modal) {
    padding: 0;
    max-width: none;
    width: auto;
    background: transparent;
    border: none;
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
