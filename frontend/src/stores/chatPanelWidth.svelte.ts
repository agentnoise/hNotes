/**
 * Chat panel width store — persists the AI chat panel width to localStorage.
 * Mirrors the same pattern as sidebarWidth.svelte.ts.
 */
import { safeGetItem, safeSetItem } from '@utils/storage';

const STORAGE_KEY = 'hnotes-chat-panel-width';
const DEFAULT_WIDTH = 380;
const MIN_WIDTH = 280;
const MAX_WIDTH = 600;

function loadStoredWidth(): number {
  const stored = safeGetItem(STORAGE_KEY);
  if (stored) {
    const parsed = Number(stored);
    if (!isNaN(parsed) && parsed >= MIN_WIDTH && parsed <= MAX_WIDTH) {
      return parsed;
    }
  }
  return DEFAULT_WIDTH;
}

let width = $state<number>(loadStoredWidth());

export function getChatPanelWidth(): number {
  return width;
}

export function setChatPanelWidth(value: number): void {
  width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));
  safeSetItem(STORAGE_KEY, String(width));
}

export function getChatPanelMinWidth(): number {
  return MIN_WIDTH;
}

export function getChatPanelMaxWidth(): number {
  return MAX_WIDTH;
}