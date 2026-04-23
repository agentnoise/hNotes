/**
 * Settings store — manages the settings modal section registry and active section.
 *
 * Uses Svelte 5 runes for shared reactive state.
 * Persists the last-opened section to localStorage under key `hnotes-settings-section`.
 */

import type { Component } from 'svelte';

const STORAGE_KEY = 'hnotes-settings-section';

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors (Safari private mode, quota exceeded, etc.)
  }
}

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A settings section entry in the registry */
export interface SettingsSection {
  /** Unique section identifier */
  id: string;
  /** Display label for the sidebar */
  label: string;
  /** Emoji or simple icon character */
  icon: string;
  /** Lazily-loaded Svelte component for the content area */
  component: () => Promise<{ default: Component }>;
}

/** Registry of all available settings sections */
let sectionRegistry = $state<SettingsSection[]>([]);

/** Currently active section id */
let activeSectionId = $state<string>('');

/** Get the current section registry */
export function getRegistry(): SettingsSection[] {
  return sectionRegistry;
}

/** Get the currently active section id */
export function getActiveSection(): string {
  return activeSectionId;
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
}
