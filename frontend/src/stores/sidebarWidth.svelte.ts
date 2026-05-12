import { safeGetItem, safeSetItem } from '@utils/storage';

const STORAGE_KEY = 'hnotes-sidebar-width';
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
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

export function getSidebarWidth(): number {
  return width;
}

export function setSidebarWidth(value: number): void {
  width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));
  safeSetItem(STORAGE_KEY, String(width));
}

export function getMinWidth(): number {
  return MIN_WIDTH;
}

export function getMaxWidth(): number {
  return MAX_WIDTH;
}