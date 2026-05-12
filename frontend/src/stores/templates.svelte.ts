// Template store — Svelte 5 runes-based state management for templates
// Provides getter/action functions for listing, creating, deleting, and instantiating templates

import {
  listTemplates as apiListTemplates,
  createTemplate as apiCreateTemplate,
  deleteTemplate as apiDeleteTemplate,
  instantiateTemplate as apiInstantiateTemplate,
} from '@api/client';
import type { TemplateEntry, TemplateType, ListTemplatesResponse, InstantiateTemplateResponse } from '@app-types/index';

let templates = $state<ListTemplatesResponse>({
  notes: [],
  databases: [],
  folders: [],
});
let workspaceRoot = $state<string>('');
let loading = $state(false);
let error = $state<string | null>(null);

export function getTemplates(): ListTemplatesResponse {
  return templates;
}

export function getNoteTemplates(): TemplateEntry[] {
  return templates.notes;
}

export function getDatabaseTemplates(): TemplateEntry[] {
  return templates.databases;
}

export function getFolderTemplates(): TemplateEntry[] {
  return templates.folders;
}

export function getWorkspaceRoot(): string {
  return workspaceRoot;
}

export function setWorkspaceRoot(root: string): void {
  workspaceRoot = root;
}

export function isLoading(): boolean {
  return loading;
}

export function getError(): string | null {
  return error;
}

export async function fetchTemplates(): Promise<void> {
  loading = true;
  error = null;
  try {
    templates = await apiListTemplates(workspaceRoot || undefined);
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to load templates';
  } finally {
    loading = false;
  }
}

export async function createTemplateFromItem(
  sourcePath: string,
  sourceType: TemplateType,
): Promise<TemplateEntry | null> {
  try {
    const result = await apiCreateTemplate(sourcePath, sourceType, workspaceRoot || undefined);
    await fetchTemplates();
    return result.template;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to create template';
    return null;
  }
}

export async function removeTemplate(templatePath: string): Promise<boolean> {
  try {
    await apiDeleteTemplate(templatePath, workspaceRoot || undefined);
    await fetchTemplates();
    return true;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to delete template';
    return false;
  }
}

export async function instantiateTemplate(
  templatePath: string,
  name: string,
  parentPath?: string,
): Promise<InstantiateTemplateResponse | null> {
  try {
    const result = await apiInstantiateTemplate(
      { template_path: templatePath, name, parent_path: parentPath },
      workspaceRoot || undefined,
    );
    return result;
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to instantiate template';
    return null;
  }
}

export function resetStore(): void {
  templates = { notes: [], databases: [], folders: [] };
  workspaceRoot = '';
  loading = false;
  error = null;
}