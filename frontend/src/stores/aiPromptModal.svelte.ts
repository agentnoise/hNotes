/**
 * AI Prompt Modal store — manages the AI slash command prompt dialog.
 *
 * Used by /ask, /write, and /translate commands to collect user input
 * before sending to the AI completion endpoint.
 */

let isOpen = $state<boolean>(false);
let title = $state<string>('');
let message = $state<string>('');
let placeholder = $state<string>('');
let submitLabel = $state<string>('OK');
let pendingResolve: ((value: string | null) => void) | null = null;

/** Get whether the prompt modal is open */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Get the modal title */
export function getTitle(): string {
  return title;
}

/** Get the modal message */
export function getMessage(): string {
  return message;
}

/** Get the input placeholder */
export function getPlaceholder(): string {
  return placeholder;
}

/** Get the submit button label */
export function getSubmitLabel(): string {
  return submitLabel;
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
  title = options.title;
  message = options.message;
  placeholder = options.placeholder ?? '';
  submitLabel = options.submitLabel ?? 'OK';
  isOpen = true;

  return new Promise((resolve) => {
    pendingResolve = resolve;
  });
}

/** Submit the prompt with the given value */
export function submitPromptModal(value: string): void {
  isOpen = false;
  if (pendingResolve) {
    pendingResolve(value.trim() || null);
    pendingResolve = null;
  }
}

/** Cancel the prompt modal */
export function cancelPromptModal(): void {
  isOpen = false;
  if (pendingResolve) {
    pendingResolve(null);
    pendingResolve = null;
  }
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  if (pendingResolve) {
    pendingResolve(null);
  }
  isOpen = false;
  title = '';
  message = '';
  placeholder = '';
  submitLabel = 'OK';
  pendingResolve = null;
}