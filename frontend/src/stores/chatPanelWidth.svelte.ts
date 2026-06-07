/**
 * Chat panel width store — persists the AI chat panel width to localStorage.
 * Mirrors the same pattern as sidebarWidth.svelte.ts; both run through
 * `persistedNumber` so the load/clamp/save dance is defined once.
 */
import { persistedNumber } from './persistedState.svelte';

const MIN_WIDTH = 280;
const MAX_WIDTH = 600;

const width = persistedNumber('hnotes-chat-panel-width', {
  default: 380,
  min: MIN_WIDTH,
  max: MAX_WIDTH,
});

export function getChatPanelWidth(): number {
  return width.get();
}

export function setChatPanelWidth(value: number): void {
  width.set(value);
}

export function getChatPanelMinWidth(): number {
  return MIN_WIDTH;
}

export function getChatPanelMaxWidth(): number {
  return MAX_WIDTH;
}
