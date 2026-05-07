/**
 * CreateDatabaseModal store — shared state for the "create database" modal.
 *
 * Centralizes modal open/close state and an optional afterCreate callback
 * so that both FileTree (+menu) and slash commands can open the same modal
 * and receive the created CreateDatabaseResponse (which includes the file path).
 */

import { createDatabase as storeCreateDatabase } from './database.svelte';
import type { CreateDatabaseResponse, ColumnDefRequest } from '@app-types/index';

let isOpen = $state(false);
let targetFolderPath = $state<string | undefined>(undefined);
let afterCreateCallback = $state<((response: CreateDatabaseResponse) => void) | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function openCreateDatabaseModal(
  callback?: (response: CreateDatabaseResponse) => void,
  folderPath?: string,
): void {
  afterCreateCallback = callback ?? null;
  targetFolderPath = folderPath;
  isOpen = true;
}

export function closeCreateDatabaseModal(): void {
  isOpen = false;
  afterCreateCallback = null;
  targetFolderPath = undefined;
}

/** Create a database via the database store, call the afterCreate callback,
 *  then close the modal. */
export async function confirmCreateDatabase(
  name: string,
  columns?: ColumnDefRequest[],
): Promise<void> {
  const response = await storeCreateDatabase(
    name.trim(),
    targetFolderPath,
    columns?.length ? columns : undefined,
  );
  if (response && afterCreateCallback) {
    afterCreateCallback(response);
  }
  isOpen = false;
  afterCreateCallback = null;
  targetFolderPath = undefined;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  isOpen = false;
  afterCreateCallback = null;
  targetFolderPath = undefined;
}