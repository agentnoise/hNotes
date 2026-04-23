<script lang="ts">
  /**
   * AppearanceSection — Custom Theme Editor
   *
   * Features:
   * - Theme selector dropdown (Default + custom themes from backend)
   * - Custom theme editor panel with dual light/dark color pickers per CSS property
   * - Save new / update existing / delete custom themes
   * - Integrates with theme toggle for light/dark switching
   */
  import {
    getCurrentMode,
    getCurrentThemeId,
    getCustomThemes,
    isLoadingThemes,
    loadThemes,
    selectTheme,
    saveCustomTheme,
    deleteCustomTheme,
    updateCustomTheme,
  } from '@stores/theme.svelte';
  import type { CustomTheme } from '@app-types/index';
  import { THEME_PROPERTIES } from '@utils/themeProperties';
  import ConfirmModal from './ConfirmModal.svelte';

  // Reactive derived values from store getters
  const currentMode = $derived(getCurrentMode());
  const currentThemeId = $derived(getCurrentThemeId());
  const customThemes = $derived(getCustomThemes());
  const loadingThemes = $derived(isLoadingThemes());

  // UI state
  let showEditor = $state(false);
  let editingTheme = $state<CustomTheme | null>(null);
  let themeName = $state('');
  let lightValues = $state<Record<string, string>>({});
  let darkValues = $state<Record<string, string>>({});
  let saving = $state(false);
  let error = $state<string | null>(null);

  // Modal state
  let showDeleteConfirm = $state(false);
  let deleteTargetId = $state<string | null>(null);

  // Load themes on mount
  $effect(() => {
    loadThemes();
  });

  function openNewThemeEditor(): void {
    editingTheme = null;
    themeName = '';
    // Pre-fill with current default theme values
    lightValues = {};
    darkValues = {};
    for (const prop of THEME_PROPERTIES) {
      lightValues[prop.name] = prop.light;
      darkValues[prop.name] = prop.dark;
    }
    showEditor = true;
    error = null;
  }

  function openEditThemeEditor(theme: CustomTheme): void {
    editingTheme = theme;
    themeName = theme.name;
    lightValues = { ...theme.light };
    darkValues = { ...theme.dark };
    showEditor = true;
    error = null;
  }

  function closeEditor(): void {
    showEditor = false;
    editingTheme = null;
    themeName = '';
    lightValues = {};
    darkValues = {};
    error = null;
  }

  async function handleSave(): Promise<void> {
    if (!themeName.trim()) {
      error = 'Theme name is required';
      return;
    }
    saving = true;
    error = null;
    try {
      if (editingTheme) {
        await updateCustomTheme(editingTheme.id, lightValues, darkValues, themeName.trim());
      } else {
        await saveCustomTheme(themeName.trim(), lightValues, darkValues);
      }
      closeEditor();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save theme';
    } finally {
      saving = false;
    }
  }

  async function handleDeleteConfirm(): Promise<void> {
    if (!deleteTargetId) return;
    await deleteCustomTheme(deleteTargetId);
    showDeleteConfirm = false;
    deleteTargetId = null;
  }

  function promptDelete(id: string): void {
    deleteTargetId = id;
    showDeleteConfirm = true;
  }

  function handleDropdownChange(event: Event): void {
    const target = event.target as HTMLSelectElement;
    const value = target.value;
    if (value === '__new__') {
      openNewThemeEditor();
    } else if (value === '__default__') {
      selectTheme(null);
    } else {
      selectTheme(value);
    }
  }

  function updateLightValue(name: string, value: string): void {
    lightValues = { ...lightValues, [name]: value };
  }

  function updateDarkValue(name: string, value: string): void {
    darkValues = { ...darkValues, [name]: value };
  }
</script>

<div class="appearance-section">
  <h2 class="section-heading">Appearance</h2>

  <!-- Theme Selector Dropdown -->
  <div class="theme-selector-row">
    <label for="theme-select" class="theme-label">Theme</label>
    <select
      id="theme-select"
      class="theme-select"
      value={currentThemeId ?? '__default__'}
      onchange={handleDropdownChange}
      disabled={loadingThemes}
    >
      <option value="__default__">Default (built-in)</option>
      {#each customThemes as theme (theme.id)}
        <option value={theme.id}>{theme.name}</option>
      {/each}
      <option value="__new__">+ New Custom Theme</option>
    </select>
  </div>

  {#if loadingThemes}
    <p class="loading-text">Loading themes...</p>
  {/if}

  <!-- Editor Panel -->
  {#if showEditor}
    <div class="editor-panel" role="region" aria-label="Custom theme editor">
      <div class="editor-header">
        <h3 class="editor-title">
          {editingTheme ? `Edit "${editingTheme.name}"` : 'New Custom Theme'}
        </h3>
        <button class="close-btn" onclick={closeEditor} aria-label="Close editor">✕</button>
      </div>

      <div class="name-row">
        <label for="theme-name-input" class="name-label">Theme Name</label>
        <input
          id="theme-name-input"
          type="text"
          class="name-input"
          bind:value={themeName}
          placeholder="My Theme"
        />
      </div>

      {#if error}
        <p class="error-text" role="alert">{error}</p>
      {/if}

      <div class="properties-header">
        <span class="prop-header-name">Property</span>
        <span class="prop-header-light">Light</span>
        <span class="prop-header-dark">Dark</span>
      </div>

      <div class="properties-scroll">
        {#each THEME_PROPERTIES as prop (prop.name)}
          <div class="property-row">
            <span class="property-name" title={prop.name}>{prop.name}</span>
            <div class="color-input-group">
              <input
                type="color"
                class="color-picker"
                value={lightValues[prop.name] ?? prop.light}
                oninput={(e) => updateLightValue(prop.name, (e.target as HTMLInputElement).value)}
                aria-label={`${prop.name} light value`}
              />
              <input
                type="text"
                class="hex-input"
                value={lightValues[prop.name] ?? prop.light}
                oninput={(e) => updateLightValue(prop.name, (e.target as HTMLInputElement).value)}
                aria-label={`${prop.name} light hex`}
              />
            </div>
            <div class="color-input-group">
              <input
                type="color"
                class="color-picker"
                value={darkValues[prop.name] ?? prop.dark}
                oninput={(e) => updateDarkValue(prop.name, (e.target as HTMLInputElement).value)}
                aria-label={`${prop.name} dark value`}
              />
              <input
                type="text"
                class="hex-input"
                value={darkValues[prop.name] ?? prop.dark}
                oninput={(e) => updateDarkValue(prop.name, (e.target as HTMLInputElement).value)}
                aria-label={`${prop.name} dark hex`}
              />
            </div>
          </div>
        {/each}
      </div>

      <div class="editor-actions">
        <button class="save-btn" onclick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save Theme'}
        </button>
      </div>
    </div>
  {/if}

  <!-- Edit / Delete actions for selected custom theme -->
  {#if currentThemeId && !showEditor}
    <div class="theme-actions">
      {#const activeTheme = customThemes.find((t) => t.id === currentThemeId)}
      {#if activeTheme}
        <button
          class="action-btn edit-btn"
          onclick={() => openEditThemeEditor(activeTheme)}
        >
          Edit Theme
        </button>
        <button
          class="action-btn delete-btn"
          onclick={() => promptDelete(activeTheme.id)}
        >
          Delete Theme
        </button>
      {/if}
    </div>
  {/if}
</div>

<!-- Delete Confirmation Modal -->
<ConfirmModal
  isOpen={showDeleteConfirm}
  title="Delete Theme"
  message="Are you sure you want to permanently delete this custom theme?"
  confirmLabel="Delete"
  onConfirm={handleDeleteConfirm}
  onCancel={() => { showDeleteConfirm = false; deleteTargetId = null; }}
/>

<style>
  .appearance-section {
    padding: 8px 0;
  }

  .section-heading {
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary, #374151);
    margin: 0 0 16px 0;
  }

  .theme-selector-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
  }

  .theme-label {
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-secondary, #6b7280);
  }

  .theme-select {
    flex: 1;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 6px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
  }

  .theme-select:focus {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 2px;
  }

  .loading-text {
    font-size: 14px;
    color: var(--color-text-tertiary, #9ca3af);
    font-style: italic;
    margin: 0 0 12px 0;
  }

  .editor-panel {
    margin-top: 16px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 8px;
    padding: 16px;
    background: var(--color-surface-secondary, #f9fafb);
  }

  .editor-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }

  .editor-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--color-text-primary, #374151);
    margin: 0;
  }

  .close-btn {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 16px;
    color: var(--color-text-secondary, #6b7280);
    padding: 4px;
    line-height: 1;
    border-radius: 4px;
  }

  .close-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .name-row {
    margin-bottom: 12px;
  }

  .name-label {
    display: block;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-secondary, #6b7280);
    margin-bottom: 4px;
  }

  .name-input {
    width: 100%;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 6px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    box-sizing: border-box;
  }

  .name-input:focus {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 2px;
  }

  .error-text {
    font-size: 13px;
    color: var(--color-danger, #dc2626);
    margin: 0 0 12px 0;
  }

  .properties-header {
    display: grid;
    grid-template-columns: 1fr 140px 140px;
    gap: 8px;
    padding: 6px 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-text-secondary, #6b7280);
    text-transform: uppercase;
    letter-spacing: 0.02em;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    margin-bottom: 4px;
  }

  .prop-header-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prop-header-light,
  .prop-header-dark {
    text-align: center;
  }

  .properties-scroll {
    max-height: 360px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .property-row {
    display: grid;
    grid-template-columns: 1fr 140px 140px;
    gap: 8px;
    align-items: center;
    padding: 6px 8px;
    border-radius: 4px;
    transition: background 0.1s ease;
  }

  .property-row:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .property-name {
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
    color: var(--color-text-secondary, #6b7280);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .color-input-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .color-picker {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 4px;
    cursor: pointer;
    background: none;
    flex-shrink: 0;
  }

  .hex-input {
    width: 80px;
    padding: 4px 6px;
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 4px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
  }

  .hex-input:focus {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 2px;
  }

  .editor-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
  }

  .save-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-inverse, #ffffff);
    background: var(--color-primary, #6366f1);
    border: none;
    border-radius: 6px;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .save-btn:hover:not(:disabled) {
    background: var(--color-primary-dark, #4338ca);
  }

  .save-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .theme-actions {
    display: flex;
    gap: 8px;
    margin-top: 12px;
  }

  .action-btn {
    padding: 6px 12px;
    font-size: 13px;
    font-weight: 500;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 6px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .action-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .delete-btn {
    color: var(--color-danger, #dc2626);
    border-color: var(--color-border-danger, #fca5a5);
  }

  .delete-btn:hover {
    background: var(--color-danger-light, #fef2f2);
  }
</style>
