/**
 * AI slash command loading state — reactive store for tracking whether
 * an AI slash command is in progress.
 *
 * Separated from aiSlashCommands.ts (plain .ts) because Svelte 5 runes
 * ($state) require .svelte.ts files to participate in reactivity.
 */

let loading = $state<boolean>(false);

/** Get whether an AI slash command is currently in progress */
export function getAiSlashLoading(): boolean {
  return loading;
}

/** Set the AI slash command loading state */
export function setAiSlashLoading(value: boolean): void {
  loading = value;
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  loading = false;
}