/**
 * CreateDatabaseModal store — shared state for the "create database" modal.
 *
 * Centralizes modal open/close state and an optional afterCreate callback
 * so that both FileTree (+menu) and slash commands can open the same modal
 * and receive the created DatabaseSchema.
 */

import { createDatabase as storeCreateDatabase } from './database.svelte';
import type { DatabaseSchema, ColumnDefRequest } from '@app-types/index';

let isOpen = $state(false);
let afterCreateCallback = $state<((schema: DatabaseSchema) => void) | null>(null);

export function getIsOpen(): boolean {
  return isOpen;
}

export function openCreateDatabaseModal(callback?: (schema: DatabaseSchema) => void): void {
  afterCreateCallback = callback ?? null;
  isOpen = true;
}

export function closeCreateDatabaseModal(): void {
  isOpen = false;
  afterCreateCallback = null;
}

/** Create a database via the database store, call the afterCreate callback,
 *  then close the modal. */
export async function confirmCreateDatabase(
  name: string,
  columns?: ColumnDefRequest[],
): Promise<void> {
  const schema = await storeCreateDatabase(name.trim(), columns?.length ? columns : undefined);
  if (schema && afterCreateCallback) {
    afterCreateCallback(schema);
  }
  isOpen = false;
  afterCreateCallback = null;
}

/** Reset store state (for testing) */
export function resetStore(): void {
  isOpen = false;
  afterCreateCallback = null;
}