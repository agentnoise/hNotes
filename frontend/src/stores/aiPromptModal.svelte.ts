/**
 * AI Prompt Modal store — manages the AI slash command prompt dialog.
 *
 * Used by /ask, /write, and /translate commands to collect user input
 * before sending to the AI completion endpoint.
 *
 * Built on `createModalStore<PromptPayload>` — the payload carries both
 * the display fields (title/message/placeholder/submitLabel) AND the
 * Promise resolver, so submit/cancel can resolve the in-flight prompt
 * without a separate module-level ref.
 */

import { createModalStore } from './modalStore.svelte';

interface PromptPayload {
  title: string;
  message: string;
  placeholder: string;
  submitLabel: string;
  /** Resolves with the trimmed input value, or null for cancel/empty. */
  resolve: (value: string | null) => void;
}

const store = createModalStore<PromptPayload>();

export function getIsOpen(): boolean {
  return store.getIsOpen();
}

export function getTitle(): string {
  return store.getPayload()?.title ?? '';
}

export function getMessage(): string {
  return store.getPayload()?.message ?? '';
}

export function getPlaceholder(): string {
  return store.getPayload()?.placeholder ?? '';
}

export function getSubmitLabel(): string {
  return store.getPayload()?.submitLabel ?? 'OK';
}

/**
 * Open the prompt modal and return a promise that resolves
 * with the user's input, or null if cancelled.
 */
export function openPromptModal(options: {
  title: string;
  message: string;
  placeholder?: string;
  submitLabel?: string;
}): Promise<string | null> {
  return new Promise((resolve) => {
    store.open({
      title: options.title,
      message: options.message,
      placeholder: options.placeholder ?? '',
      submitLabel: options.submitLabel ?? 'OK',
      resolve,
    });
  });
}

/** Submit the prompt with the given value */
export function submitPromptModal(value: string): void {
  const payload = store.getPayload();
  store.close();
  payload?.resolve(value.trim() || null);
}

/** Cancel the prompt modal */
export function cancelPromptModal(): void {
  const payload = store.getPayload();
  store.close();
  payload?.resolve(null);
}

/** Reset store state (for test isolation). Resolves any in-flight prompt with null. */
export function resetStore(): void {
  const payload = store.getPayload();
  store.resetStore();
  payload?.resolve(null);
}
