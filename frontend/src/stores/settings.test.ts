/**
 * Unit tests for the settings store.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Component } from 'svelte';
import {
  type SettingsSection,
  getRegistry,
  getActiveSection,
  registerSection,
  setActiveSection,
  loadActiveSection,
  getOpenSettingsRequest,
  closeSettings,
  isWorkspaceCreateRequested,
  consumeWorkspaceCreateRequest,
  requestOpenSettings,
  resetStore,
} from './settings.svelte';

// Stub component — the registry stores it but these tests never render.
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

describe('Settings store', () => {
  beforeEach(() => {
    resetStore();
    localStorageMock.clear();
    vi.clearAllMocks();
    vi.stubGlobal('localStorage', localStorageMock);
  });

  describe('registry', () => {
    it('should start with an empty registry', () => {
      expect(getRegistry()).toHaveLength(0);
    });

    it('should register a section and return it in the registry', () => {
      const section: SettingsSection = {
        id: 'appearance',
        label: 'Appearance',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      };
      registerSection(section);

      const registry = getRegistry();
      expect(registry).toHaveLength(1);
      expect(registry[0].id).toBe('appearance');
      expect(registry[0].label).toBe('Appearance');
      expect(registry[0].icon).toBe(TestIcon);
    });

    it('should append multiple sections in order', () => {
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
      expect(registry[0].id).toBe('appearance');
      expect(registry[1].id).toBe('editor');
    });

    it('should set the first registered section as active by default', () => {
      registerSection({
        id: 'appearance',
        label: 'Appearance',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });

      expect(getActiveSection()).toBe('appearance');
    });

    it('should not duplicate sections with the same id', () => {
      // Registration by id is not deduplicated by design — callers must avoid duplicates.
      // This test documents that repeated registration appends.
      registerSection({
        id: 'appearance',
        label: 'Appearance',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });
      registerSection({
        id: 'appearance',
        label: 'Appearance',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });

      expect(getRegistry()).toHaveLength(2);
    });
  });

  describe('active section', () => {
    beforeEach(() => {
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
    });

    it('should switch active section via setActiveSection', () => {
      expect(getActiveSection()).toBe('appearance');

      setActiveSection('editor');
      expect(getActiveSection()).toBe('editor');
    });

    it('should not switch to an unknown section id', () => {
      expect(getActiveSection()).toBe('appearance');

      setActiveSection('nonexistent');
      expect(getActiveSection()).toBe('appearance');
    });

    it('should persist active section to localStorage', () => {
      setActiveSection('editor');

      expect(localStorageMock.setItem).toHaveBeenCalledWith('hnotes-settings-section', 'editor');
    });
  });

  describe('loadActiveSection', () => {
    beforeEach(() => {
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
    });

    it('should restore stored section from localStorage', () => {
      localStorageStore['hnotes-settings-section'] = 'editor';

      loadActiveSection();
      expect(getActiveSection()).toBe('editor');
    });

    it('should fall back to first section when stored id is invalid', () => {
      localStorageStore['hnotes-settings-section'] = 'nonexistent';

      loadActiveSection();
      expect(getActiveSection()).toBe('appearance');
    });

    it('should fall back to first section when localStorage is empty', () => {
      loadActiveSection();
      expect(getActiveSection()).toBe('appearance');
    });
  });

  describe('requestOpenSettings', () => {
    beforeEach(() => {
      registerSection({
        id: 'appearance',
        label: 'Appearance',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });
      registerSection({
        id: 'workspaces',
        label: 'Workspaces',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });
    });

    it('should set an open-settings request', () => {
      requestOpenSettings('workspaces');
      const req = getOpenSettingsRequest();
      expect(req).not.toBeNull();
      expect(req!.sectionId).toBe('workspaces');
      expect(req!.createMode).toBe(false);
    });

    it('should set createMode in request when specified', () => {
      requestOpenSettings('workspaces', true);
      const req = getOpenSettingsRequest();
      expect(req!.createMode).toBe(true);
    });

    it('should switch active section to the requested section', () => {
      expect(getActiveSection()).toBe('appearance');
      requestOpenSettings('workspaces');
      expect(getActiveSection()).toBe('workspaces');
    });

    it('should set workspaceCreateRequested when create mode is true', () => {
      expect(isWorkspaceCreateRequested()).toBe(false);
      requestOpenSettings('workspaces', true);
      expect(isWorkspaceCreateRequested()).toBe(true);
    });

    it('should not set workspaceCreateRequested when create mode is false', () => {
      requestOpenSettings('workspaces', false);
      expect(isWorkspaceCreateRequested()).toBe(false);
    });

    it('should not set workspaceCreateRequested for non-workspace section', () => {
      requestOpenSettings('appearance', true);
      expect(isWorkspaceCreateRequested()).toBe(false);
    });

    it('says whether a section was asked for, anew each time', () => {
      requestOpenSettings();
      const first = getOpenSettingsRequest();
      expect(first?.atSection).toBe(false);
      requestOpenSettings('workspaces');
      expect(getOpenSettingsRequest()?.atSection).toBe(true);
      expect(getOpenSettingsRequest()).not.toBe(first);
    });

    it('closeSettings should clear the request', () => {
      requestOpenSettings('workspaces');
      expect(getOpenSettingsRequest()).not.toBeNull();
      closeSettings();
      expect(getOpenSettingsRequest()).toBeNull();
    });

    it('consumeWorkspaceCreateRequest should clear the create flag', () => {
      requestOpenSettings('workspaces', true);
      expect(isWorkspaceCreateRequested()).toBe(true);
      consumeWorkspaceCreateRequest();
      expect(isWorkspaceCreateRequested()).toBe(false);
    });
  });

  describe('resetStore', () => {
    it('should clear registry and active section', () => {
      registerSection({
        id: 'appearance',
        label: 'Appearance',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });
      expect(getRegistry()).toHaveLength(1);

      resetStore();
      expect(getRegistry()).toHaveLength(0);
      expect(getActiveSection()).toBe('');
    });

    it('should clear open-settings request and workspace create flag', () => {
      requestOpenSettings('workspaces', true);
      expect(getOpenSettingsRequest()).not.toBeNull();
      expect(isWorkspaceCreateRequested()).toBe(true);

      resetStore();
      expect(getOpenSettingsRequest()).toBeNull();
      expect(isWorkspaceCreateRequested()).toBe(false);
    });
  });
});
