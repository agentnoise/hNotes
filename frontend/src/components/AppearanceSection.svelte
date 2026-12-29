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
    setMode,
    saveCustomTheme,
    deleteCustomTheme,
    updateCustomTheme,
    getScope,
    setScope,
    BUILT_IN_THEMES,
    isDarkMode,
    getPreferredLightMode,
    getPreferredDarkMode,
    selectThemeMode,
    switchLayout,
    setNotebookColor,
  } from '@stores/theme.svelte';
  import { getLayout, getNotebookColor, getPictureSize, hasSideTabs, setPictureSize, setSideTabs } from '@stores/layout.svelte';
  import { isOnePage } from '@stores/notebook.svelte';
  import type { LayoutMode, NotebookColor, PictureSize } from '@stores/layout.svelte';
  import type { ThemeScope } from '@stores/theme.svelte';
  import type { CustomTheme } from '@app-types/index';
  import { THEME_PROPERTIES, getThemePropertyDefaults } from '@utils/themeProperties';
  import ConfirmModal from './ConfirmModal.svelte';
  import { onMount } from 'svelte';

  // Built-in themes split by canvas brightness for the Appearance picker.
  const lightThemes = BUILT_IN_THEMES.filter((t) => !isDarkMode(t.value));
  const darkThemes = BUILT_IN_THEMES.filter((t) => isDarkMode(t.value));

  // Reactive derived values from store getters
  const currentMode = $derived(getCurrentMode());
  const preferredLight = $derived(getPreferredLightMode());
  const preferredDark = $derived(getPreferredDarkMode());
  const currentThemeId = $derived(getCurrentThemeId());
  const customThemes = $derived(getCustomThemes());
  const loadingThemes = $derived(isLoadingThemes());
  const currentScope = $derived(getScope());

  const currentLayout = $derived(getLayout());
  const notebookColor = $derived(getNotebookColor());
  const pictureSize = $derived(getPictureSize());

  const PICTURE_SIZE_OPTIONS: { value: PictureSize; label: string }[] = [
    { value: 'small', label: 'Small' },
    { value: 'medium', label: 'Medium' },
    { value: 'large', label: 'Large' },
  ];

  const LAYOUT_OPTIONS: { value: LayoutMode; label: string; hint: string }[] = [
    { value: 'classic', label: 'Classic', hint: 'Sidebar, tabs and themes' },
    { value: 'notebook', label: 'Notebook', hint: 'An open book with folder tabs' },
  ];

  const NOTEBOOK_COLOR_OPTIONS: { value: NotebookColor; label: string }[] = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'system', label: 'Same as computer' },
  ];

  const SCOPE_OPTIONS: { value: ThemeScope; label: string; hint: string }[] = [
    { value: 'global', label: 'Global', hint: 'Same theme everywhere' },
    { value: 'per-workspace', label: 'Per-workspace', hint: 'Each workspace has its own theme' },
  ];

  // UI state
  let showEditor = $state(false);
  let editingTheme = $state<CustomTheme | null>(null);
  let themeName = $state('');
  let lightValues = $state<Record<string, string>>({});
  let darkValues = $state<Record<string, string>>({});
  let saving = $state(false);
  let error = $state<string | null>(null);
  let searchQuery = $state('');

  // Dirty state tracking (UXB-003)
  let initialSnapshot = $state<{ name: string; light: Record<string, string>; dark: Record<string, string> } | null>(null);
  let showDirtyConfirm = $state(false);
  let pendingCloseAction = $state<(() => void) | null>(null);

  // Modal state
  let showDeleteConfirm = $state(false);
  let deleteTargetId = $state<string | null>(null);

  // Load themes on mount
  onMount(() => {
    loadThemes();
  });

  function isDirty(): boolean {
    if (!initialSnapshot) return false;
    if (themeName.trim() !== initialSnapshot.name) return true;
    for (let i = 0; i < THEME_PROPERTIES.length; i++) {
      const prop = THEME_PROPERTIES[i];
      if ((lightValues[prop.name] ?? prop.light) !== initialSnapshot.light[prop.name]) return true;
      if ((darkValues[prop.name] ?? prop.dark) !== initialSnapshot.dark[prop.name]) return true;
    }
    return false;
  }

  function takeSnapshot(): void {
    const lightSnap: Record<string, string> = {};
    const darkSnap: Record<string, string> = {};
    for (const prop of THEME_PROPERTIES) {
      lightSnap[prop.name] = lightValues[prop.name] ?? prop.light;
      darkSnap[prop.name] = darkValues[prop.name] ?? prop.dark;
    }
    initialSnapshot = { name: themeName.trim(), light: lightSnap, dark: darkSnap };
  }

  function openNewThemeEditor(): void {
    editingTheme = null;
    themeName = '';
    lightValues = {};
    darkValues = {};
    for (const prop of THEME_PROPERTIES) {
      lightValues[prop.name] = prop.light;
      darkValues[prop.name] = prop.dark;
    }
    showEditor = true;
    error = null;
    searchQuery = '';
    takeSnapshot();
    requestAnimationFrame(() => {
      document.getElementById('theme-name-input')?.focus();
    });
  }

  function openEditThemeEditor(theme: CustomTheme): void {
    editingTheme = theme;
    themeName = theme.name;
    lightValues = { ...theme.light };
    darkValues = { ...theme.dark };
    showEditor = true;
    error = null;
    searchQuery = '';
    takeSnapshot();
    requestAnimationFrame(() => {
      document.getElementById('theme-name-input')?.focus();
    });
  }

  function closeEditor(): void {
    showEditor = false;
    editingTheme = null;
    themeName = '';
    lightValues = {};
    darkValues = {};
    error = null;
    searchQuery = '';
    initialSnapshot = null;
    pendingCloseAction = null;
  }

  function tryCloseEditor(closeAction: () => void): void {
    if (isDirty()) {
      showDirtyConfirm = true;
      pendingCloseAction = closeAction;
    } else {
      closeAction();
    }
  }

  function handleDirtyConfirm(): void {
    showDirtyConfirm = false;
    if (pendingCloseAction) {
      pendingCloseAction();
      pendingCloseAction = null;
    }
  }

  function handleDirtyCancel(): void {
    showDirtyConfirm = false;
    pendingCloseAction = null;
  }

  async function handleSave(): Promise<void> {
    const trimmedName = themeName.trim();
    if (!trimmedName) {
      error = 'Theme name is required';
      return;
    }
    if (trimmedName.length > 40) {
      error = 'Theme name must be 40 characters or less';
      return;
    }
    // Name uniqueness (UXI-008)
    const duplicate = customThemes.find(
      (t) => t.name.toLowerCase() === trimmedName.toLowerCase() && t.id !== editingTheme?.id,
    );
    if (duplicate) {
      error = 'A theme with this name already exists';
      return;
    }
    saving = true;
    error = null;
    try {
      if (editingTheme) {
        await updateCustomTheme(editingTheme.id, lightValues, darkValues, trimmedName);
        // Re-apply if currently active (UXB-001)
        if (currentThemeId === editingTheme.id) {
          await selectTheme(editingTheme.id);
        }
      } else {
        const newTheme = await saveCustomTheme(trimmedName, lightValues, darkValues);
        // Auto-select newly saved theme (UXB-001)
        await selectTheme(newTheme.id);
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

  function selectScope(scope: ThemeScope): void {
    if (scope === currentScope) return;
    setScope(scope);
    if (scope === 'per-workspace') {
      // Immediately snapshot the current theme as this workspace's
      // preference. setMode() is scope-aware (29A) and now persists
      // theme_mode + theme_id to the active workspace's settings.
      setMode(getCurrentMode());
    }
    // Switching to 'global' intentionally leaves any saved per-workspace
    // theme keys in place so they remain as fallbacks if the user later
    // re-enables per-workspace scope.
  }

  function updateLightValue(name: string, value: string): void {
    lightValues = { ...lightValues, [name]: value };
  }

  function updateDarkValue(name: string, value: string): void {
    darkValues = { ...darkValues, [name]: value };
  }

  function resetProperty(name: string): void {
    const defaults = getThemePropertyDefaults(name);
    if (defaults) {
      lightValues = { ...lightValues, [name]: defaults.light };
      darkValues = { ...darkValues, [name]: defaults.dark };
    }
  }

  function isValidHex(value: string): boolean {
    return /^#([0-9A-Fa-f]{3}){1,2}$/.test(value);
  }

  function normalizeHex(value: string): string {
    const trimmed = value.trim();
    if (/^#([0-9A-Fa-f]{3}){1,2}$/.test(trimmed)) return trimmed;
    return '#000000';
  }

  // Filtered properties by search query (UXI-001)
  const filteredProperties = $derived(
    searchQuery.trim()
      ? THEME_PROPERTIES.filter(
          (p) =>
            p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
            p.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
            p.category.toLowerCase().includes(searchQuery.toLowerCase()),
        )
      : THEME_PROPERTIES,
  );

  // Group filtered properties by category (UXB-002)
  function groupedProperties(): Record<string, typeof THEME_PROPERTIES> {
    const groups: Record<string, typeof THEME_PROPERTIES> = {};
    for (const prop of filteredProperties) {
      if (!groups[prop.category]) groups[prop.category] = [];
      groups[prop.category].push(prop);
    }
    return groups;
  }

  // Active custom theme for edit/delete actions
  const activeTheme = $derived(customThemes.find((t) => t.id === currentThemeId) ?? null);
</script>

<div class="appearance-section">
  <h2 class="section-heading">Appearance</h2>

  <!-- Classic / Notebook, per device. Notebook has its own colors, so the
       theme controls below are only for Classic. -->
  <div class="theme-picker-row">
    <span class="theme-label" id="layout-label">Layout</span>
    <div class="scope-toggle" role="group" aria-labelledby="layout-label">
      {#each LAYOUT_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="scope-option"
          class:active={currentLayout === opt.value}
          aria-pressed={currentLayout === opt.value}
          onclick={() => switchLayout(opt.value)}
        >
          <span class="scope-option-label">{opt.label}</span>
          <span class="scope-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if currentLayout === 'notebook'}
  <div class="theme-picker-row">
    <span class="theme-label" id="notebook-color-label">Light or dark</span>
    <div class="scope-toggle" role="group" aria-labelledby="notebook-color-label">
      {#each NOTEBOOK_COLOR_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="scope-option"
          class:active={notebookColor === opt.value}
          aria-pressed={notebookColor === opt.value}
          onclick={() => setNotebookColor(opt.value)}
        >
          <span class="scope-option-label">{opt.label}</span>
        </button>
      {/each}
    </div>
  </div>
  <div class="theme-picker-row">
    <span class="theme-label" id="picture-size-label">Folder pictures</span>
    <div class="scope-toggle" role="group" aria-labelledby="picture-size-label">
      {#each PICTURE_SIZE_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="scope-option"
          class:active={pictureSize === opt.value}
          aria-pressed={pictureSize === opt.value}
          onclick={() => setPictureSize(opt.value)}
        >
          <span class="scope-option-label">{opt.label}</span>
        </button>
      {/each}
    </div>
  </div>
  {#if !isOnePage()}
  <div class="theme-picker-row">
    <span class="theme-label" id="side-tabs-label">Side tabs</span>
    <div class="scope-toggle" role="group" aria-labelledby="side-tabs-label">
      {#each [{ on: true, label: 'Show' }, { on: false, label: 'Hide' }] as opt (opt.label)}
        <button
          type="button"
          class="scope-option"
          class:active={hasSideTabs() === opt.on}
          aria-pressed={hasSideTabs() === opt.on}
          onclick={() => setSideTabs(opt.on)}
        >
          <span class="scope-option-label">{opt.label}</span>
        </button>
      {/each}
    </div>
  </div>
  {/if}
  <p class="scope-helper">
    {#if !isOnePage()}Without side tabs, your folders are in Contents.{/if}
    These choices are for this device only. Your themes belong to the Classic
    layout and are back as you left them when you switch.
  </p>
  {:else}

  <!-- Built-in themes, split by brightness. Pick a preferred light + dark
       theme; the sidebar day/night toggle swaps between them. -->
  <div class="theme-groups">
    {#each [{ heading: 'Light', themes: lightThemes, preferred: preferredLight }, { heading: 'Dark', themes: darkThemes, preferred: preferredDark }] as group (group.heading)}
      <div class="theme-group">
        <span class="theme-group-head">{group.heading}</span>
        <div class="theme-picker">
          {#each group.themes as themeOption (themeOption.value)}
            <button
              class="theme-option"
              class:selected={group.preferred === themeOption.value}
              class:active={currentMode === themeOption.value}
              aria-pressed={group.preferred === themeOption.value}
              onclick={() => selectThemeMode(themeOption.value)}
              aria-label="Use {themeOption.label} as the {group.heading.toLowerCase()} theme"
            >
              <span class="theme-swatch" data-theme-preview={themeOption.value}></span>
              <span class="theme-option-label">{themeOption.label}</span>
              {#if currentMode === themeOption.value}
                <span class="theme-active-tag">Active</span>
              {/if}
            </button>
          {/each}
        </div>
      </div>
    {/each}
  </div>

  <!-- Theme Scope (Goal 29B) -->
  <div class="theme-picker-row">
    <span class="theme-label" id="theme-scope-label">Theme scope</span>
    <div class="scope-toggle" role="group" aria-labelledby="theme-scope-label">
      {#each SCOPE_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="scope-option"
          class:active={currentScope === opt.value}
          aria-pressed={currentScope === opt.value}
          onclick={() => selectScope(opt.value)}
        >
          <span class="scope-option-label">{opt.label}</span>
          <span class="scope-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>
  {#if currentScope === 'per-workspace'}
    <p class="scope-helper">
      Changing the theme only affects the current workspace. Switching
      workspaces will apply that workspace's theme.
    </p>
  {/if}

  <!-- Theme Selector Dropdown -->
  <div class="theme-selector-row">
    <label for="theme-select" class="theme-label">Custom Theme</label>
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
        <button
          class="close-btn"
          onclick={() => tryCloseEditor(closeEditor)}
          aria-label="Close editor"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
      </div>

      <div class="name-row">
        <label for="theme-name-input" class="name-label">Theme Name</label>
        <input
          id="theme-name-input"
          type="text"
          class="name-input"
          bind:value={themeName}
          placeholder="My Theme"
          maxlength="40"
        />
      </div>

      {#if error}
        <p class="error-text" role="alert">{error}</p>
      {/if}

      <!-- Search filter (UXI-001) -->
      <div class="search-row">
        <input
          type="search"
          class="search-input"
          bind:value={searchQuery}
          placeholder="Search properties…"
          aria-label="Search theme properties"
        />
        <span class="search-count">{filteredProperties.length} / {THEME_PROPERTIES.length}</span>
      </div>

      <div class="properties-header">
        <span class="prop-header-name">Property</span>
        <span class="prop-header-light">Light</span>
        <span class="prop-header-dark">Dark</span>
      </div>

      <div class="properties-scroll">
        {#each Object.entries(groupedProperties()) as [category, props] (category)}
          <div class="category-group" role="group" aria-label={category}>
            <div class="category-header">{category}</div>
            {#each props as prop (prop.name)}
              <div class="property-row">
                <div class="property-info" title={prop.name}>
                  <span class="property-label">{prop.label}</span>
                  <span class="property-name">{prop.name}</span>
                </div>
                <div class="color-input-group">
                  <input
                    type="color"
                    class="color-picker"
                    value={isValidHex(lightValues[prop.name] ?? prop.light) ? (lightValues[prop.name] ?? prop.light) : '#000000'}
                    oninput={(e) => updateLightValue(prop.name, (e.target as HTMLInputElement).value)}
                    aria-label={`${prop.label} light value`}
                  />
                  <input
                    type="text"
                    class="hex-input"
                    value={lightValues[prop.name] ?? prop.light}
                    oninput={(e) => updateLightValue(prop.name, normalizeHex((e.target as HTMLInputElement).value))}
                    onblur={(e) => {
                      const val = (e.target as HTMLInputElement).value.trim();
                      if (!isValidHex(val)) {
                        const defaults = getThemePropertyDefaults(prop.name);
                        updateLightValue(prop.name, defaults?.light ?? prop.light);
                      }
                    }}
                    aria-label={`${prop.label} light hex`}
                  />
                  <button
                    class="reset-btn"
                    onclick={() => resetProperty(prop.name)}
                    aria-label={`Reset ${prop.label} to default`}
                    title="Reset to default"
                  >↺</button>
                </div>
                <div class="color-input-group">
                  <input
                    type="color"
                    class="color-picker"
                    value={isValidHex(darkValues[prop.name] ?? prop.dark) ? (darkValues[prop.name] ?? prop.dark) : '#000000'}
                    oninput={(e) => updateDarkValue(prop.name, (e.target as HTMLInputElement).value)}
                    aria-label={`${prop.label} dark value`}
                  />
                  <input
                    type="text"
                    class="hex-input"
                    value={darkValues[prop.name] ?? prop.dark}
                    oninput={(e) => updateDarkValue(prop.name, normalizeHex((e.target as HTMLInputElement).value))}
                    onblur={(e) => {
                      const val = (e.target as HTMLInputElement).value.trim();
                      if (!isValidHex(val)) {
                        const defaults = getThemePropertyDefaults(prop.name);
                        updateDarkValue(prop.name, defaults?.dark ?? prop.dark);
                      }
                    }}
                    aria-label={`${prop.label} dark hex`}
                  />
                  <button
                    class="reset-btn"
                    onclick={() => resetProperty(prop.name)}
                    aria-label={`Reset ${prop.label} to default`}
                    title="Reset to default"
                  >↺</button>
                </div>
              </div>
            {/each}
          </div>
        {/each}
      </div>

      <div class="editor-actions">
        <button class="cancel-btn" onclick={() => tryCloseEditor(closeEditor)}>Cancel</button>
        <button class="save-btn" onclick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save Theme'}
        </button>
      </div>
    </div>
  {/if}

  <!-- Edit / Delete actions for selected custom theme -->
  {#if currentThemeId && !showEditor && activeTheme}
    <div class="theme-actions">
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
    </div>
  {/if}
  {/if}
</div>

<!-- Delete Confirmation Modal (UXI-005: destructive) -->
<ConfirmModal
  isOpen={showDeleteConfirm}
  title="Delete Theme"
  message="Are you sure you want to permanently delete this custom theme?"
  confirmLabel="Delete"
  destructive={true}
  onConfirm={handleDeleteConfirm}
  onCancel={() => { showDeleteConfirm = false; deleteTargetId = null; }}
/>

<!-- Dirty Changes Confirmation Modal (UXB-003) -->
<ConfirmModal
  isOpen={showDirtyConfirm}
  title="Unsaved Changes"
  message="You have unsaved changes. If you close the editor, your changes will be lost."
  confirmLabel="Discard Changes"
  destructive={true}
  onConfirm={handleDirtyConfirm}
  onCancel={handleDirtyCancel}
/>

<style>
  .appearance-section {
    padding: 8px 0;
  }

  .theme-picker-row {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 20px;
  }

  .theme-groups {
    display: flex;
    flex-direction: column;
    gap: 18px;
    margin-bottom: 20px;
  }

  .theme-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .theme-group-head {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
  }

  .theme-picker {
    display: flex;
    gap: 8px;
    flex: 1;
  }

  /* The whole button is the swatch: the colour preview fills it, with the
     label + Active tag overlaid. Preview gradients are global rules in
     theme.css (fixed per-theme colours). */
  .theme-option {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 60px;
    padding: 0;
    border: 2px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    background: var(--color-surface-secondary);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .theme-option:hover {
    border-color: var(--color-interactive);
  }

  /* Preferred pick for this brightness (the toggle endpoint). */
  .theme-option.selected {
    border-color: var(--color-interactive);
  }

  /* Currently-applied theme — preferred pick plus a ring + Active tag. */
  .theme-option.active {
    border-color: var(--color-interactive);
    box-shadow: 0 0 0 1px var(--color-interactive);
  }

  .theme-swatch {
    position: absolute;
    inset: 0;
  }

  .theme-option-label {
    position: absolute;
    left: 5px;
    bottom: 5px;
    z-index: 1;
    max-width: calc(100% - 10px);
    padding: 2px 7px;
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .theme-active-tag {
    position: absolute;
    right: 5px;
    top: 5px;
    z-index: 1;
    padding: 2px 6px;
    border-radius: var(--border-radius-sm);
    background: var(--color-interactive);
    color: var(--color-text-inverse);
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 8.5px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  /* Theme scope toggle (Goal 29B) */
  .scope-toggle {
    display: flex;
    gap: 8px;
    flex: 1;
  }

  .scope-option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    flex: 1;
    padding: 8px 12px;
    border: 2px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    background: var(--color-surface-primary);
    cursor: pointer;
    text-align: left;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .scope-option:hover {
    border-color: var(--color-interactive);
  }

  .scope-option.active {
    border-color: var(--color-interactive);
    background: var(--color-surface-active);
  }

  .scope-option-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .scope-option-hint {
    font-size: 11px;
    color: var(--color-text-secondary);
  }

  .scope-helper {
    margin: -12px 0 20px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--color-text-tertiary);
  }

  .section-heading {
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary);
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
    color: var(--color-text-secondary);
  }

  .theme-select {
    flex: 1;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .theme-select:focus {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }

  .loading-text {
    font-size: 14px;
    color: var(--color-text-tertiary);
    font-style: italic;
    margin: 0 0 12px 0;
  }

  .editor-panel {
    margin-top: 16px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    padding: 16px;
    background: var(--color-surface-secondary);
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
    color: var(--color-text-primary);
    margin: 0;
  }

  .close-btn {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--color-text-secondary);
    padding: 4px;
    line-height: 1;
    border-radius: var(--border-radius-sm);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .close-btn:hover {
    background: var(--color-surface-hover);
  }

  .name-row {
    margin-bottom: 12px;
  }

  .name-label {
    display: block;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-secondary);
    margin-bottom: 4px;
  }

  .name-input {
    width: 100%;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    box-sizing: border-box;
  }

  .name-input:focus {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }

  .error-text {
    font-size: 13px;
    color: var(--color-danger);
    margin: 0 0 12px 0;
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }

  .search-input {
    flex: 1;
    padding: 6px 10px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }

  .search-input:focus {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }

  .search-count {
    font-size: 12px;
    color: var(--color-text-tertiary);
    white-space: nowrap;
  }

  .properties-header {
    display: grid;
    grid-template-columns: 1fr 140px 140px;
    gap: 8px;
    padding: 6px 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--color-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.02em;
    border-bottom: 1px solid var(--color-border-primary);
    margin-bottom: 4px;
    position: sticky;
    top: 0;
    background: var(--color-surface-secondary);
    z-index: var(--z-index-base);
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

  .category-group {
    margin-bottom: 4px;
  }

  .category-header {
    font-size: 12px;
    font-weight: 700;
    color: var(--color-text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 8px 8px 4px;
    position: sticky;
    top: 0;
    background: var(--color-surface-secondary);
    z-index: var(--z-index-base);
  }

  .property-row {
    display: grid;
    grid-template-columns: 1fr 140px 140px;
    gap: 8px;
    align-items: center;
    padding: 6px 8px;
    border-radius: var(--border-radius-sm);
    transition: background 0.1s ease;
  }

  .property-row:hover {
    background: var(--color-surface-hover);
  }

  .property-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .property-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .property-name {
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--color-text-tertiary);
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
    width: 32px;
    height: 32px;
    padding: 2px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    cursor: pointer;
    background: none;
    flex-shrink: 0;
  }

  .hex-input {
    width: 80px;
    padding: 4px 6px;
    font-size: 12px;
    font-family: var(--font-mono);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }

  .hex-input:focus {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }

  .reset-btn {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 14px;
    color: var(--color-text-tertiary);
    padding: 2px;
    line-height: 1;
    border-radius: var(--border-radius-sm);
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  .property-row:hover .reset-btn {
    opacity: 1;
  }

  .reset-btn:hover {
    color: var(--color-text-secondary);
    background: var(--color-surface-hover);
  }

  .editor-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--color-border-primary);
  }

  .cancel-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-secondary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .cancel-btn:hover {
    background: var(--color-surface-hover);
  }

  .save-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-inverse);
    background: var(--color-primary);
    border: none;
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .save-btn:hover:not(:disabled) {
    background: var(--color-primary-dark);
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
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .action-btn:hover {
    background: var(--color-surface-hover);
  }

  .delete-btn {
    color: var(--color-danger);
    border-color: var(--color-border-danger);
  }

  .delete-btn:hover {
    background: var(--color-danger-light);
  }
</style>
