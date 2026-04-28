/**
 * CreateItemModal store — shared state for the "create note/folder" modal.
 *
 * Both FileTree and FileTreeNode trigger this modal. Previously each
 * component managed its own state tuple, which was duplicated. This
 * store centralizes that state.
 */

import { createNewNote, createNewFolder } from './fileTree.svelte';

let isOpen = $state(false);
let type = $state<'note' | 'folder'>('note');
let parentPath = $state<string | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function getType(): 'note' | 'folder' {
  return type;
}

export function getParentPath(): string | null {
  return parentPath;
}

export function openCreateItemModal(itemType: 'note' | 'folder', parent: string | null): void {
  type = itemType;
  parentPath = parent;
  isOpen = true;
}

export function closeCreateItemModal(): void {
  isOpen = false;
}

export function confirmCreateItem(name: string): void {
  isOpen = false;
  if (type === 'note') {
    createNewNote(parentPath, name);
  } else {
    createNewFolder(parentPath, name);
  }
}

export function resetStore(): void {
  isOpen = false;
  type = 'note';
  parentPath = null;
}