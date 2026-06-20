/**
 * Settings store — manages the settings modal section registry and active section.
 *
 * Uses Svelte 5 runes for shared reactive state.
 * Persists the last-opened section to localStorage under key `hnotes-settings-section`.
 *
 * Also provides `requestOpenSettings()` for components (like WorkspaceSwitcher)
 * to request that the settings modal be opened to a specific section. FileTree
 * owns the modal's open/close state and watches `getOpenSettingsRequest()`.
 */

import type { Component } from 'svelte';
import { safeSetItem, safeGetItem } from '@utils/storage';

const STORAGE_KEY = 'hnotes-settings-section';

/** A settings section entry in the registry */
export interface SettingsSection {
  /** Unique section identifier */
  id: string;
  /** Display label for the sidebar */
  label: string;
  /** Lucide-style icon component rendered into the sidebar.
   *  Typed as `any` because lucide-svelte exports overload-rich components
   *  that resist a strict `Component<{...}>` signature; size/strokeWidth
   *  are passed through at the call site in SettingsModal. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon: any;
  /** Lazily-loaded Svelte component for the content area */
  component: () => Promise<{ default: Component }>;
}

/** Registry of all available settings sections */
let sectionRegistry = $state<SettingsSection[]>([]);

/** Currently active section id */
let activeSectionId = $state<string>('');

/**
 * Pending open-settings request.
 * When non-null, FileTree should open the Settings modal, switch to the
 * requested section, and (optionally) signal create mode.
 * After consuming, call `consumeOpenSettingsRequest()` to clear it.
 */
let openSettingsRequest = $state<{ sectionId: string; createMode?: boolean } | null>(null);

/**
 * When true, WorkspaceSection should auto-open its create form.
 * Set by requestOpenSettings('workspaces', true) and consumed by WorkspaceSection
 * when it mounts or becomes active.
 */
let workspaceCreateRequested = $state(false);

/** Get the current section registry */
export function getRegistry(): SettingsSection[] {
  return sectionRegistry;
}

/** Get the currently active section id */
export function getActiveSection(): string {
  return activeSectionId;
}

/** Get the pending open-settings request (or null if none pending) */
export function getOpenSettingsRequest(): { sectionId: string; createMode?: boolean } | null {
  return openSettingsRequest;
}

/** Clear the pending open-settings request after consuming it */
export function consumeOpenSettingsRequest(): void {
  openSettingsRequest = null;
}

/** Check whether workspace create mode has been requested */
export function isWorkspaceCreateRequested(): boolean {
  return workspaceCreateRequested;
}

/** Clear the workspace create request after WorkspaceSection has consumed it */
export function consumeWorkspaceCreateRequest(): void {
  workspaceCreateRequested = false;
}

/**
/**
 * Request that the settings modal be opened to a specific section.
 * Components like WorkspaceSwitcher call this; FileTree watches for
 * the request and opens the modal accordingly.
 *
 * @param sectionId - Optional. The section to switch to (e.g.,
 *   'workspaces'). When omitted, the modal opens at whatever section
 *   was last active — useful for a generic "Open Settings" button.
 * @param createMode - If true, signal the section to open in create mode (e.g., workspace creation form)
 */
export function requestOpenSettings(sectionId?: string, createMode?: boolean): void {
  const effectiveId = sectionId ?? activeSectionId;
  openSettingsRequest = { sectionId: effectiveId, createMode: createMode ?? false };
  // Only switch sections when an explicit target was passed — a
  // section-less open should leave the last-active section in place.
  if (sectionId) {
    setActiveSection(sectionId);
  }
  if (createMode && effectiveId === 'workspaces') {
    workspaceCreateRequested = true;
  }
}

/**
 * Register a new settings section.
 * Sections are appended in order; the first registered section becomes
 * the default active section if none is stored.
 */
export function registerSection(section: SettingsSection): void {
  sectionRegistry = [...sectionRegistry, section];
  if (activeSectionId === '' || !sectionRegistry.find((s) => s.id === activeSectionId)) {
    activeSectionId = sectionRegistry[0]?.id ?? '';
  }
}

/**
 * Set the active section by id.
 * Persists the choice to localStorage.
 */
export function setActiveSection(id: string): void {
  const exists = sectionRegistry.some((s) => s.id === id);
  if (!exists) return;
  activeSectionId = id;
  if (typeof localStorage !== 'undefined') {
    safeSetItem(STORAGE_KEY, id);
  }
}

/**
 * Load the stored active section from localStorage.
 * Falls back to the first registered section if none stored or stored id is invalid.
 */
export function loadActiveSection(): void {
  if (typeof localStorage === 'undefined') {
    activeSectionId = sectionRegistry[0]?.id ?? '';
    return;
  }
  const stored = safeGetItem(STORAGE_KEY);
  const valid = stored && sectionRegistry.some((s) => s.id === stored);
  activeSectionId = valid ? stored : (sectionRegistry[0]?.id ?? '');
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  sectionRegistry = [];
  activeSectionId = '';
  openSettingsRequest = null;
  workspaceCreateRequested = false;
}
