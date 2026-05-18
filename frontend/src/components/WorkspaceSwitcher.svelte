<script lang="ts">
  import {
    getWorkspaces,
    getActiveWorkspaceId,
    getActiveWorkspace,
    setActiveWorkspace as setActiveWorkspaceId,
  } from '@stores/workspaceStore.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';

  let dropdownOpen = $state(false);

  /** Index of the workspace option currently focused by keyboard (-1 = none) */
  let focusedIndex = $state(-1);

  // Reactive derived values from store getters
  const workspaces = $derived(getWorkspaces());
  const activeWorkspaceId = $derived(getActiveWorkspaceId());
  const activeWorkspace = $derived(getActiveWorkspace());

  /** Display name for the active workspace */
  const activeName = $derived(activeWorkspace?.name.trim() || 'No workspace');

  /** Whether the workspace list is empty (zero-workspace state) */
  const hasNoWorkspaces = $derived(workspaces.length === 0);

  /** Total focusable items in the dropdown: workspace entries + 2 action items */
  const totalFocusable = $derived(workspaces.length + 2);

  /**
   * Map a logical focus index to an item type.
   * 0..workspaces.length-1 = workspace entries
   * workspaces.length = "Create workspace" action
   * workspaces.length+1 = "Manage workspaces" action
   */
  const CREATE_ACTION_INDEX = $derived(workspaces.length);
  const MANAGE_ACTION_INDEX = $derived(workspaces.length + 1);

  function toggleDropdown(): void {
    dropdownOpen = !dropdownOpen;
    if (dropdownOpen) {
      // Focus the active workspace item (or first item) when dropdown opens
      const activeIdx = workspaces.findIndex((ws) => ws.id === activeWorkspaceId);
      focusedIndex = activeIdx >= 0 ? activeIdx : 0;
    } else {
      focusedIndex = -1;
    }
  }

  function closeDropdown(): void {
    dropdownOpen = false;
    focusedIndex = -1;
  }

  function handleSelect(id: string): void {
    if (id !== activeWorkspaceId) {
      setActiveWorkspaceId(id);
    }
    closeDropdown();
  }

  function handleCreateWorkspace(): void {
    closeDropdown();
    requestOpenSettings('workspaces', true);
  }

  function handleManageWorkspaces(): void {
    closeDropdown();
    requestOpenSettings('workspaces', false);
  }

  /** Focus an item by index, clamping to valid range including action items */
  function focusOption(index: number): void {
    if (totalFocusable === 0) return;
    focusedIndex = Math.max(0, Math.min(index, totalFocusable - 1));
    const el = document.getElementById(`workspace-option-${focusedIndex}`);
    if (el) {
      el.focus();
    }
  }

  /** Handle keyboard events on the dropdown list */
  function handleListKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault();
        const next = focusedIndex < totalFocusable - 1 ? focusedIndex + 1 : 0;
        focusOption(next);
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        const prev = focusedIndex > 0 ? focusedIndex - 1 : totalFocusable - 1;
        focusOption(prev);
        break;
      }
      case 'Home': {
        event.preventDefault();
        focusOption(0);
        break;
      }
      case 'End': {
        event.preventDefault();
        focusOption(totalFocusable - 1);
        break;
      }
      case 'Escape': {
        closeDropdown();
        break;
      }
      default:
        break;
    }
  }

  /** Handle keyboard events on individual option buttons */
  function handleItemKeydown(event: KeyboardEvent, id: string): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleSelect(id);
    }
  }

  /** Handle keyboard events on action items */
  function handleActionKeydown(event: KeyboardEvent, action: 'create' | 'manage'): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (action === 'create') {
        handleCreateWorkspace();
      } else {
        handleManageWorkspaces();
      }
    }
  }
</script>

{#if hasNoWorkspaces}
  <!-- Zero-workspace state: muted label that opens settings to create one -->
  <button
    class="workspace-switcher-btn workspace-switcher-btn--empty"
    onclick={handleCreateWorkspace}
    title="No workspace — create one"
    aria-label="No workspace — create one"
  >
    <span class="workspace-name workspace-name--empty">No workspace — create one</span>
  </button>
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="workspace-switcher" onkeydown={handleListKeydown}>
    <button
      class="workspace-switcher-btn"
      onclick={toggleDropdown}
      title="Switch workspace"
      aria-label="Switch workspace"
      aria-expanded={dropdownOpen}
      aria-haspopup="listbox"
    >
      <span class="workspace-name">{activeName}</span>
      <span class="workspace-arrow" aria-hidden="true">▾</span>
    </button>
    {#if dropdownOpen}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div class="click-overlay" onclick={closeDropdown}></div>
      <ul class="workspace-dropdown" role="listbox" aria-label="Workspace list">
        {#each workspaces as ws, index (ws.id)}
          <li>
            <button
              id="workspace-option-{index}"
              class="workspace-option"
              class:workspace-option--active={ws.id === activeWorkspaceId}
              class:workspace-option--focused={index === focusedIndex}
              role="option"
              aria-selected={ws.id === activeWorkspaceId}
              tabindex="-1"
              onclick={() => handleSelect(ws.id)}
              onkeydown={(e) => handleItemKeydown(e, ws.id)}
              onfocus={() => (focusedIndex = index)}
            >
              <span class="workspace-option-name">{ws.name}</span>
              {#if ws.id === activeWorkspaceId}
                <span class="workspace-option-check" aria-hidden="true">✓</span>
              {/if}
            </button>
          </li>
        {/each}
        <li class="workspace-dropdown-divider" role="separator"></li>
        <li>
          <button
            id="workspace-option-{CREATE_ACTION_INDEX}"
            class="workspace-action"
            class:workspace-option--focused={focusedIndex === CREATE_ACTION_INDEX}
            role="option"
            tabindex="-1"
            onclick={handleCreateWorkspace}
            onkeydown={(e) => handleActionKeydown(e, 'create')}
            onfocus={() => (focusedIndex = CREATE_ACTION_INDEX)}
          >
            <span class="workspace-action-icon" aria-hidden="true">➕</span>
            <span>Create workspace</span>
          </button>
        </li>
        <li>
          <button
            id="workspace-option-{MANAGE_ACTION_INDEX}"
            class="workspace-action"
            class:workspace-option--focused={focusedIndex === MANAGE_ACTION_INDEX}
            role="option"
            tabindex="-1"
            onclick={handleManageWorkspaces}
            onkeydown={(e) => handleActionKeydown(e, 'manage')}
            onfocus={() => (focusedIndex = MANAGE_ACTION_INDEX)}
          >
            <span class="workspace-action-icon" aria-hidden="true">⚙️</span>
            <span>Manage workspaces</span>
          </button>
        </li>
      </ul>
    {/if}
  </div>
{/if}

<style>
  .workspace-switcher {
    position: relative;
  }

  .workspace-switcher-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    background: none;
    border: none;
    cursor: pointer;
    padding: 2px 6px;
    border-radius: var(--border-radius-sm);
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-primary, #374151);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    line-height: 1;
    transition: background-color 0.15s ease;
  }

  .workspace-switcher-btn:hover {
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
  }

  .workspace-switcher-btn:focus-visible {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 2px;
  }

  /* Zero-workspace muted label style */
  .workspace-switcher-btn--empty {
    color: var(--color-text-tertiary, #9ca3af);
    font-weight: 500;
    text-transform: none;
  }

  .workspace-switcher-btn--empty:hover {
    color: var(--color-text-secondary, #6b7280);
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
  }

  .workspace-name {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .workspace-name--empty {
    max-width: none;
  }

  .workspace-arrow {
    font-size: 10px;
    opacity: 0.6;
  }

  .workspace-dropdown {
    position: absolute;
    left: 0;
    top: 100%;
    margin-top: 4px;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #ddd);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 160px;
    max-height: 240px;
    overflow-y: auto;
    z-index: var(--z-index-overlay);
    list-style: none;
    margin: 0;
  }

  .workspace-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
    transition: background-color 0.1s ease;
  }

  .workspace-option:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .workspace-option--active {
    font-weight: 600;
    color: var(--color-interactive, #3b82f6);
  }

  .workspace-option:focus-visible,
  .workspace-option--focused {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: -2px;
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .workspace-option-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .workspace-option-check {
    font-size: 12px;
    color: var(--color-interactive, #3b82f6);
    flex-shrink: 0;
  }

  .workspace-dropdown-divider {
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    margin: 4px 0;
  }

  .workspace-action {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 12px;
    color: var(--color-text-secondary, #6b7280);
    transition: background-color 0.1s ease;
  }

  .workspace-action:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .workspace-action:focus-visible,
  .workspace-action.workspace-option--focused {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: -2px;
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .workspace-action-icon {
    font-size: 12px;
    line-height: 1;
    flex-shrink: 0;
  }
</style>
