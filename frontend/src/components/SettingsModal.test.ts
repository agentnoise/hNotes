/**
 * Integration tests for SettingsModal component logic.
 *
 * Since Svelte 5 components with $state/$effect runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store wiring, section registry, and localStorage persistence logic.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Component } from 'svelte';
import {
  getRegistry,
  getActiveSection,
  registerSection,
  setActiveSection,
  loadActiveSection,
  resetStore,
} from '@stores/settings.svelte';

// Stub icon component for the section registry — never rendered here.
const TestIcon = (() => null) as unknown as Component;

// Mock localStorage
const localStorageStore: Record<string, string> = {};
const localStorageMock = {
  getItem: vi.fn((key: string): string | null => localStorageStore[key] ?? null),
  setItem: vi.fn((key: string, value: string): void => {
    localStorageStore[key] = value;
  }),
  removeItem: vi.fn((key: string): void => {
    delete localStorageStore[key];
  }),
  clear: vi.fn((): void => {
    Object.keys(localStorageStore).forEach((k) => delete localStorageStore[k]);
  }),
  get length(): number {
    return Object.keys(localStorageStore).length;
  },
};

describe('SettingsModal integration', () => {
  beforeEach(() => {
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();
    vi.stubGlobal('localStorage', localStorageMock);
  });

  it('should register the Appearance section as the first section', () => {
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    const registry = getRegistry();
    expect(registry).toHaveLength(1);
    expect(registry[0].id).toBe('appearance');
    expect(registry[0].label).toBe('Appearance');
    expect(registry[0].icon).toBe(TestIcon);
  });

  it('should set Appearance as the active section by default', () => {
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    expect(getActiveSection()).toBe('appearance');
  });

  it('should allow adding a second section without restructuring', () => {
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });
    registerSection({
      id: 'editor',
      label: 'Editor',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    const registry = getRegistry();
    expect(registry).toHaveLength(2);
    expect(registry[1].id).toBe('editor');
  });

  it('should persist the active section to localStorage when switched', () => {
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });
    registerSection({
      id: 'editor',
      label: 'Editor',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    setActiveSection('editor');
    expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-settings-section', 'editor');
  });

  it('should restore the active section from localStorage on load', () => {
    localStorageStore['hnotes-settings-section'] = 'editor';

    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });
    registerSection({
      id: 'editor',
      label: 'Editor',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    loadActiveSection();
    expect(getActiveSection()).toBe('editor');
  });

  it('should fall back to the first section when localStorage has an invalid id', () => {
    localStorageStore['hnotes-settings-section'] = 'nonexistent';

    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    loadActiveSection();
    expect(getActiveSection()).toBe('appearance');
  });

  it('should fall back to the first section when localStorage is empty', () => {
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    loadActiveSection();
    expect(getActiveSection()).toBe('appearance');
  });

  it('should expose the active section id for aria-labelledby binding', () => {
    registerSection({
      id: 'appearance',
      label: 'Appearance',
      icon: TestIcon,
      component: async () => ({ default: {} as never }),
    });

    expect(getActiveSection()).toBe('appearance');
    setActiveSection('appearance');
    expect(getActiveSection()).toBe('appearance');
  });
});
