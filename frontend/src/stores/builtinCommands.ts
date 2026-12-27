/**
 * §65 Built-in command registration — the seed set of commands available in
 * the ⌘⇧P palette. Called once at app startup (after the settings sections
 * register, so the per-section "Open Settings: …" commands can be generated).
 */
import { registerCommand } from './commands.svelte';
import { toggleFocusMode } from './focusMode.svelte';
import { toggleNavigation } from './compactLayout.svelte';
import { BUILT_IN_THEMES, selectThemeMode, switchLayout, toggleMode } from './theme.svelte';
import { isNotebookLayout } from './layout.svelte';
import { requestOpenSettings, getRegistry } from './settings.svelte';
import { openSearch } from './search.svelte';
import { openSwitcher } from './quickSwitcher.svelte';
import { openGraph } from './globalGraph.svelte';
import { openCreateItemModal } from './createItemModal.svelte';
import { showKeys } from './notebook.svelte';
import { openSlip } from './capture.svelte';
import { openNewProject } from './newProject.svelte';
import { openLogToProject, canLogToProject } from './logToProject.svelte';
import { openNewSource, openAddExistingSources } from './sources.svelte';
import { getActions as getAiActions, isActionEnabled as isAiActionEnabled } from './aiActions.svelte';
import { invokeAiAction } from '@utils/aiActionRunner';

let registered = false;

export function registerBuiltinCommands(): void {
  if (registered) return;
  registered = true;

  // View / navigation
  registerCommand({ id: 'view.focus', title: 'Toggle Focus Mode', group: 'View', run: toggleFocusMode });
  registerCommand({ id: 'view.sidebar', title: 'Toggle Sidebar', group: 'View', keybinding: '⌘\\', when: () => !isNotebookLayout(), run: toggleNavigation });
  registerCommand({ id: 'view.contents', title: 'Contents', group: 'View', keybinding: '⌘\\', when: isNotebookLayout, run: toggleNavigation });
  registerCommand({ id: 'view.keys', title: 'Keyboard Shortcuts', group: 'View', when: isNotebookLayout, run: () => showKeys(true) });
  registerCommand({ id: 'nav.search', title: 'Search Notes', group: 'Navigation', keybinding: '⌘K', run: openSearch });
  registerCommand({ id: 'nav.switcher', title: 'Go to Note…', group: 'Navigation', keybinding: '⌘O', run: openSwitcher });
  registerCommand({ id: 'view.graph', title: 'Open Global Graph', group: 'View', run: openGraph });

  // Appearance
  registerCommand({ id: 'appearance.daynight', title: 'Toggle Day / Night', group: 'Appearance', run: toggleMode });
  registerCommand({
    id: 'layout.notebook',
    title: 'Switch to Notebook Layout',
    group: 'Appearance',
    when: () => !isNotebookLayout(),
    run: () => switchLayout('notebook'),
  });
  registerCommand({
    id: 'layout.classic',
    title: 'Switch to Classic Layout',
    group: 'Appearance',
    when: isNotebookLayout,
    run: () => switchLayout('classic'),
  });
  // The built-in themes belong to the Classic layout.
  for (const theme of BUILT_IN_THEMES) {
    registerCommand({
      id: `theme.${theme.value}`,
      title: `Theme: ${theme.label}`,
      group: 'Appearance',
      when: () => !isNotebookLayout(),
      run: () => selectThemeMode(theme.value),
    });
  }

  // Settings — general + one per registered section
  registerCommand({ id: 'settings.open', title: 'Open Settings', group: 'Settings', run: () => requestOpenSettings() });
  for (const section of getRegistry()) {
    registerCommand({
      when: section.notebookOnly ? isNotebookLayout : undefined,
      id: `settings.${section.id}`,
      title: `Open Settings: ${section.label}`,
      group: 'Settings',
      run: () => requestOpenSettings(section.id),
    });
  }

  // File
  registerCommand({ id: 'file.newNote', title: 'New Note', group: 'File', run: () => openCreateItemModal('note', null) });
  registerCommand({ id: 'file.slip', title: 'Write It Down', group: 'File', when: isNotebookLayout, run: openSlip });
  registerCommand({ id: 'file.newFolder', title: 'New Folder', group: 'File', run: () => openCreateItemModal('folder', null) });
  registerCommand({ id: 'file.newProject', title: 'New Project', group: 'File', run: openNewProject });
  registerCommand({ id: 'file.newSource', title: 'New Source', group: 'File', run: openNewSource });
  registerCommand({ id: 'file.addExistingSources', title: 'Add Existing Notes to Sources', group: 'File', run: openAddExistingSources });
  registerCommand({
    id: 'edit.logToProject',
    title: 'Log to Project…',
    group: 'Edit',
    when: canLogToProject,
    run: openLogToProject,
  });

  // §63 AI Actions — one command per built-in action, hidden when disabled.
  for (const action of getAiActions()) {
    registerCommand({
      id: `ai-action.${action.id}`,
      title: `AI: ${action.label}`,
      group: 'AI',
      when: () => isAiActionEnabled(action.id),
      run: () => void invokeAiAction(action.id),
    });
  }
}

/** Test isolation. */
export function resetBuiltinCommands(): void {
  registered = false;
}
