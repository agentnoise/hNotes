/**
 * AI Chat panel visibility store.
 * Uses Svelte 5 runes for shared reactive state.
 */

let isOpen = $state<boolean>(false);

/** Get whether the chat panel is open */
export function getIsOpen(): boolean {
  return isOpen;
}

/** Toggle the chat panel open/closed */
export function toggleChatPanel(): void {
  isOpen = !isOpen;
}

/** Open the chat panel */
export function openChatPanel(): void {
  isOpen = true;
}

/** Close the chat panel */
export function closeChatPanel(): void {
  isOpen = false;
}

/** A question typed outside the panel, waiting for it to be sent. */
let pendingQuestion = $state<string | null>(null);

/** Open the panel and ask it something. */
export function askChat(question: string): void {
  pendingQuestion = question;
  isOpen = true;
}

export function getPendingQuestion(): string | null {
  return pendingQuestion;
}

/** Hand over the waiting question; it is asked once. */
export function takePendingQuestion(): string | null {
  const question = pendingQuestion;
  pendingQuestion = null;
  return question;
}

/** A passage to ask about, waiting to be put in the message field. */
let pendingQuote = $state<string | null>(null);

/** Open the panel with a passage quoted in the message field, ready for a
 *  question about it. */
export function quoteInChat(passage: string): void {
  pendingQuote = passage;
  isOpen = true;
}

export function getPendingQuote(): string | null {
  return pendingQuote;
}

/** Hand over the waiting passage; it is quoted once. */
export function takePendingQuote(): string | null {
  const passage = pendingQuote;
  pendingQuote = null;
  return passage;
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  isOpen = false;
  pendingQuestion = null;
  pendingQuote = null;
}