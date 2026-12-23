/**
 * Settings store — the sections of Settings, the one that is showing, and
 * whether Settings is open. Classic shows it as a window (SettingsModal),
 * Notebook on the two pages of the book.
 *
 * Uses Svelte 5 runes for shared reactive state.
 * Persists the last-opened section to localStorage under key `hnotes-settings-section`.
 *
 * `requestOpenSettings()` opens it from anywhere, at a section or where it was
 * last; `closeSettings()` closes it.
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
  /** A few words on what is in it, for the list in Notebook. */
  about?: string;
  /** For what Classic doesn't have. */
  notebookOnly?: boolean;
  /** Lazily-loaded Svelte component for the content area */
  component: () => Promise<{ default: Component }>;
}

/** Registry of all available settings sections */
let sectionRegistry = $state<SettingsSection[]>([]);

/** Currently active section id */
let activeSectionId = $state<string>('');

/** How Settings was asked for. */
export interface OpenSettingsRequest {
  sectionId: string;
  createMode?: boolean;
  /** Whether that section was asked for, not just Settings. */
  atSection?: boolean;
}

/** The request that opened Settings, or null while it is closed. A new object
 *  each time, also when Settings was already open. */
let openSettingsRequest = $state.raw<OpenSettingsRequest | null>(null);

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

/** The request that opened Settings, or null while it is closed */
export function getOpenSettingsRequest(): OpenSettingsRequest | null {
  return openSettingsRequest;
}

export function closeSettings(): void {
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
 * Open Settings, at a section or where it was last.
 *
 * @param sectionId - Optional. The section to switch to (e.g.,
 *   'workspaces'). When omitted, it opens at whatever section
 *   was last active — useful for a generic "Open Settings" button.
 * @param createMode - If true, signal the section to open in create mode (e.g., workspace creation form)
 */
export function requestOpenSettings(sectionId?: string, createMode?: boolean): void {
  const effectiveId = sectionId ?? activeSectionId;
  openSettingsRequest = { sectionId: effectiveId, createMode: createMode ?? false, atSection: sectionId !== undefined };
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
