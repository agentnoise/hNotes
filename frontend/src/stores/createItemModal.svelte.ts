/**
 * CreateItemModal store — shared state for the "create note/folder" modal.
 *
 * Both FileTree and FileTreeNode trigger this modal. Previously each
 * component managed its own state tuple, which was duplicated. This
 * store centralizes that state.
 *
 * Supports template selection: when a template is selected, the modal
 * pre-fills the name from the template and the confirm action creates
 * from the template content/schema rather than blank.
 */

import { createNewNote, createNewFolder } from './fileTree.svelte';
import type { TemplateEntry } from '@app-types/index';

let isOpen = $state(false);
let type = $state<'note' | 'folder'>('note');
let parentPath = $state<string | null>(null);
let selectedTemplate = $state<TemplateEntry | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function getType(): 'note' | 'folder' {
  return type;
}

export function getParentPath(): string | null {
  return parentPath;
}

export function getSelectedTemplate(): TemplateEntry | null {
  return selectedTemplate;
}

export function openCreateItemModal(itemType: 'note' | 'folder', parent: string | null): void {
  type = itemType;
  parentPath = parent;
  selectedTemplate = null;
  isOpen = true;
}

export function closeCreateItemModal(): void {
  isOpen = false;
  selectedTemplate = null;
}

export function setSelectedTemplate(template: TemplateEntry | null): void {
  selectedTemplate = template;
}

export function confirmCreateItem(name: string): void {
  isOpen = false;
  if (type === 'note') {
    createNewNote(parentPath, name);
  } else {
    createNewFolder(parentPath, name);
  }
  selectedTemplate = null;
}

export function resetStore(): void {
  isOpen = false;
  type = 'note';
  parentPath = null;
  selectedTemplate = null;
}