<script lang="ts">
  import {
    getWorkspaces,
    getActiveWorkspaceId,
    getActiveWorkspace,
    setActiveWorkspace as setActiveWorkspaceId,
  } from '@stores/workspaceStore.svelte';

  let dropdownOpen = $state(false);

  /** Index of the workspace option currently focused by keyboard (-1 = none) */
  let focusedIndex = $state(-1);

  // Reactive derived values from store
  const workspaces = $derived(getWorkspaces());
  const activeWorkspaceId = $derived(getActiveWorkspaceId());
  const activeWorkspace = $derived(getActiveWorkspace());

  /** Display name for the active workspace */
  const activeName = $derived(activeWorkspace?.name ?? 'No workspace');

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

  /** Focus a workspace option by index, clamping to valid range */
  function focusOption(index: number): void {
    if (workspaces.length === 0) return;
    focusedIndex = Math.max(0, Math.min(index, workspaces.length - 1));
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
        // Wrap from last to first
        const next = focusedIndex < workspaces.length - 1 ? focusedIndex + 1 : 0;
        focusOption(next);
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        // Wrap from first to last
        const prev = focusedIndex > 0 ? focusedIndex - 1 : workspaces.length - 1;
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
        focusOption(workspaces.length - 1);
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
    // Arrow and Home/End are handled by the list-level handler via bubbling
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleSelect(id);
    }
  }
</script>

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
    <div class="workspace-overlay" onclick={closeDropdown}></div>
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
    </ul>
  {/if}
</div>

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
    border-radius: 4px;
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

  .workspace-name {
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .workspace-arrow {
    font-size: 10px;
    opacity: 0.6;
  }

  .workspace-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 998;
  }

  .workspace-dropdown {
    position: absolute;
    left: 0;
    top: 100%;
    margin-top: 4px;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #ddd);
    border-radius: 6px;
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 160px;
    max-height: 240px;
    overflow-y: auto;
    z-index: 999;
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
</style>
