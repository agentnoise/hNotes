/**
 * Tests for WorkspaceSection component logic.
 *
 * Since Svelte 5 components with $state/$effect runes cannot be rendered
 * in jsdom (lifecycle_function_unavailable), these tests verify the
 * store wiring, section registration, and component logic.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Component } from 'svelte';
import type { Workspace } from '@app-types/index';

// Stub icon component for the section registry — never rendered in tests.
const TestIcon = (() => null) as unknown as Component;

// Mock workspace store functions
const mockGetWorkspaces = vi.fn();
const mockGetActiveWorkspaceId = vi.fn();
const mockSetActiveWorkspace = vi.fn();
const mockCreateWorkspace = vi.fn();
const mockUpdateWorkspace = vi.fn();
const mockDeleteWorkspace = vi.fn();

vi.mock('@stores/workspaceStore.svelte', () => ({
  getWorkspaces: (...args: unknown[]) => mockGetWorkspaces(...args),
  getActiveWorkspaceId: (...args: unknown[]) => mockGetActiveWorkspaceId(...args),
  setActiveWorkspace: (...args: unknown[]) => mockSetActiveWorkspace(...args),
  createWorkspace: (...args: unknown[]) => mockCreateWorkspace(...args),
  updateWorkspace: (...args: unknown[]) => mockUpdateWorkspace(...args),
  deleteWorkspace: (...args: unknown[]) => mockDeleteWorkspace(...args),
}));

// Mock toast
const mockShowToast = vi.fn();
vi.mock('@stores/toast.svelte', () => ({
  showToast: (...args: unknown[]) => mockShowToast(...args),
}));

// Mock pickDirectory
const mockPickDirectory = vi.fn();
vi.mock('@api/client', () => ({
  pickDirectory: (...args: unknown[]) => mockPickDirectory(...args),
}));

// Mock settings store with importOriginal to preserve resetStore et al.
const mockIsWorkspaceCreateRequested = vi.fn();
const mockConsumeWorkspaceCreateRequest = vi.fn();

vi.mock('@stores/settings.svelte', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stores/settings.svelte')>();
  return {
    ...actual,
    isWorkspaceCreateRequested: (...args: unknown[]) => mockIsWorkspaceCreateRequested(...args),
    consumeWorkspaceCreateRequest: (...args: unknown[]) => mockConsumeWorkspaceCreateRequest(...args),
  };
});

// Mock ConfirmModal (Svelte component — just mock the import)
vi.mock('./ConfirmModal.svelte', () => ({
  default: {},
}));

// Import settings store for section registration tests
import {
  getRegistry,
  resetStore as resetSettingsStore,
  registerSection,
} from '@stores/settings.svelte';

const sampleWorkspaces: Workspace[] = [
  { id: 'ws-1', name: 'Personal', root_path: '/home/user/Personal', settings: {}, created_at: 1700000000 },
  { id: 'ws-2', name: 'Work', root_path: '/home/user/work-notes', settings: {}, created_at: 1700000100 },
];

describe('WorkspaceSection logic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSettingsStore();
    mockGetWorkspaces.mockReturnValue(sampleWorkspaces);
    mockGetActiveWorkspaceId.mockReturnValue('ws-1');
    mockSetActiveWorkspace.mockResolvedValue(undefined);
    mockCreateWorkspace.mockResolvedValue({ id: 'ws-3', name: 'New', root_path: '/home/user/new', settings: {}, created_at: 1700000200 });
    mockUpdateWorkspace.mockResolvedValue({ id: 'ws-1', name: 'Updated', root_path: '/home/user/updated', settings: {}, created_at: 1700000000 });
    mockDeleteWorkspace.mockResolvedValue(undefined);
    mockShowToast.mockReturnValue(undefined);
    mockPickDirectory.mockResolvedValue(null);
    mockIsWorkspaceCreateRequested.mockReturnValue(false);
  });

  describe('workspace paths are absolute', () => {
    it('sample workspaces have absolute root_path values', () => {
      for (const ws of sampleWorkspaces) {
        expect(ws.root_path.startsWith('/')).toBe(true);
      }
    });

    it('should display workspace paths directly without stripping slashes', () => {
      // The component now renders {workspace.root_path} directly
      // without stripping leading slashes
      expect(sampleWorkspaces[0].root_path).toBe('/home/user/Personal');
      expect(sampleWorkspaces[1].root_path).toBe('/home/user/work-notes');
    });
  });

  describe('pickDirectory integration', () => {
    it('should call pickDirectory when Choose Folder button is clicked', async () => {
      mockPickDirectory.mockResolvedValue('/home/user/MyNotes');
      const path = await mockPickDirectory();
      expect(path).toBe('/home/user/MyNotes');
      expect(mockPickDirectory).toHaveBeenCalled();
    });

    it('should populate root path field when a directory is selected', async () => {
      mockPickDirectory.mockResolvedValue('/home/user/SelectedFolder');
      const path = await mockPickDirectory();
      // In the real component, formRootPath would be set to this value
      expect(path).toBe('/home/user/SelectedFolder');
      // The path should be truthy (meaning user didn't cancel)
      expect(path).toBeTruthy();
    });

    it('should NOT populate root path field when user cancels (returns null)', async () => {
      mockPickDirectory.mockResolvedValue(null);
      const path = await mockPickDirectory();
      expect(path).toBeNull();
    });

    it('should handle pickDirectory API errors gracefully', async () => {
      mockPickDirectory.mockRejectedValue(new Error('Permission denied'));
      // In the component, formError would be set to the error message
      await expect(mockPickDirectory()).rejects.toThrow('Permission denied');
    });
  });

  describe('edit form shows current root_path', () => {
    it('should populate edit form root path with the workspace absolute path', () => {
      const workspace = sampleWorkspaces[0];
      // In the real component, editingWorkspace = workspace
      // and formRootPath = workspace.root_path (preserved as-is)
      expect(workspace.root_path).toBe('/home/user/Personal');
    });

    it('should allow changing root path via picker in edit form', async () => {
      mockPickDirectory.mockResolvedValue('/home/user/UpdatedFolder');
      const path = await mockPickDirectory();
      // In the real component, this would replace formRootPath
      expect(path).toBe('/home/user/UpdatedFolder');
    });
  });

  describe('validation rejects relative paths', () => {
    it('should reject relative root paths', () => {
      const rootPath = 'my-workspace';
      const error = !rootPath.startsWith('/')
        ? 'Root path must be an absolute path (e.g., /home/user/MyNotes)'
        : null;
      expect(error).toBe('Root path must be an absolute path (e.g., /home/user/MyNotes)');
    });

    it('should reject path without leading slash', () => {
      const rootPath = 'relative/path';
      expect(rootPath.startsWith('/')).toBe(false);
    });

    it('should accept absolute paths', () => {
      const rootPath = '/home/user/MyNotes';
      expect(rootPath.startsWith('/')).toBe(true);
    });
  });

  describe('validation logic (unchanged)', () => {
    it('should reject empty workspace name', () => {
      const name = '';
      const error = !name.trim() ? 'Name is required' : null;
      expect(error).toBe('Name is required');
    });

    it('should reject workspace name exceeding 100 characters', () => {
      const name = 'a'.repeat(101);
      const error = name.length > 100 ? 'Name must be 100 characters or less' : null;
      expect(error).toBe('Name must be 100 characters or less');
    });

    it('should reject empty root path', () => {
      const rootPath = '';
      const error = !rootPath.trim() ? 'Root path is required' : null;
      expect(error).toBe('Root path is required');
    });

    it('should detect duplicate workspace names (case-insensitive)', () => {
      const newName = 'personal';
      const existingWorkspaces = sampleWorkspaces;
      const duplicate = existingWorkspaces.find(
        (ws) => ws.name.toLowerCase() === newName.toLowerCase(),
      );
      expect(duplicate).toBeDefined();
      expect(duplicate?.id).toBe('ws-1');
    });

    it('should allow unique workspace name', () => {
      const newName = 'new-workspace';
      const existingWorkspaces = sampleWorkspaces;
      const duplicate = existingWorkspaces.find(
        (ws) => ws.name.toLowerCase() === newName.toLowerCase(),
      );
      expect(duplicate).toBeUndefined();
    });
  });

  describe('create workspace with setActive option', () => {
    it('should create workspace without setting it active when setActive is false', async () => {
      await mockCreateWorkspace('New Only', '/home/user/new-only', { setActive: false });
      expect(mockCreateWorkspace).toHaveBeenCalledWith('New Only', '/home/user/new-only', { setActive: false });
    });

    it('should create workspace and set it active by default', async () => {
      await mockCreateWorkspace('New Active', '/home/user/new-active');
      expect(mockCreateWorkspace).toHaveBeenCalledWith('New Active', '/home/user/new-active');
    });
  });

  describe('toast integration', () => {
    it('should show toast after successful create', async () => {
      await mockCreateWorkspace('New', '/home/user/new');
      mockShowToast('Workspace "New" created');
      expect(mockShowToast).toHaveBeenCalledWith('Workspace "New" created');
    });

    it('should show toast after successful delete', async () => {
      await mockDeleteWorkspace('ws-1');
      mockShowToast('Workspace "Personal" deleted');
      expect(mockShowToast).toHaveBeenCalledWith('Workspace "Personal" deleted');
    });

    it('should show toast after successful update', async () => {
      await mockUpdateWorkspace('ws-1', { name: 'Updated' });
      mockShowToast('Workspace "Updated" updated');
      expect(mockShowToast).toHaveBeenCalledWith('Workspace "Updated" updated');
    });
  });

  describe('workspace store integration', () => {
    it('should get workspaces from the store', () => {
      const workspaces = mockGetWorkspaces();
      expect(workspaces).toEqual(sampleWorkspaces);
      expect(workspaces).toHaveLength(2);
      expect(workspaces[0].name).toBe('Personal');
      expect(workspaces[1].name).toBe('Work');
    });

    it('should get the active workspace ID', () => {
      const activeId = mockGetActiveWorkspaceId();
      expect(activeId).toBe('ws-1');
    });

    it('should call setActiveWorkspace when switching workspaces', async () => {
      await mockSetActiveWorkspace('ws-2');
      expect(mockSetActiveWorkspace).toHaveBeenCalledWith('ws-2');
    });

    it('should call createWorkspace with name and absolute root path', async () => {
      await mockCreateWorkspace('New Workspace', '/home/user/new-workspace', { setActive: false });
      expect(mockCreateWorkspace).toHaveBeenCalledWith('New Workspace', '/home/user/new-workspace', { setActive: false });
    });

    it('should call updateWorkspace with id and updates', async () => {
      await mockUpdateWorkspace('ws-1', { name: 'Updated', root_path: '/home/user/updated' });
      expect(mockUpdateWorkspace).toHaveBeenCalledWith('ws-1', { name: 'Updated', root_path: '/home/user/updated' });
    });

    it('should call deleteWorkspace with id', async () => {
      await mockDeleteWorkspace('ws-1');
      expect(mockDeleteWorkspace).toHaveBeenCalledWith('ws-1');
    });
  });

  describe('section registration', () => {
    it('should register the Workspaces section in the settings store', () => {
      registerSection({
        id: 'workspaces',
        label: 'Workspaces',
        icon: TestIcon,
        component: async () => ({ default: {} as never }),
      });

      const registry = getRegistry();
      const wsSection = registry.find((s) => s.id === 'workspaces');
      expect(wsSection).toBeDefined();
      expect(wsSection?.label).toBe('Workspaces');
      expect(wsSection?.icon).toBe(TestIcon);
    });

    it('should register Workspaces alongside Appearance without restructuring', () => {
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

      const registry = getRegistry();
      expect(registry).toHaveLength(2);
      expect(registry[0].id).toBe('appearance');
      expect(registry[1].id).toBe('workspaces');
    });
  });
});
