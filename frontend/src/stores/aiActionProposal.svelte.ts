/**
 * §63 AI Note Actions — proposal state.
 *
 * An action's result is never applied silently: the runner sets a proposal
 * here, the review modal shows it for consent (prune tags / edit the summary),
 * and only Apply mutates the note. `running` tracks the in-flight action id so
 * the UI can show a spinner and disable re-runs.
 */
import type { AiAction } from './aiActions.svelte';

/** A reviewable result from running an action against the current note. */
export interface AiProposal {
  action: AiAction;
  /** Present for `output: 'tags'`. */
  tags?: string[];
  /** Present for `output: 'summary-attr'`. */
  summary?: string;
}

let proposal = $state<AiProposal | null>(null);
let runningActionId = $state<string | null>(null);

export function getProposal(): AiProposal | null {
  return proposal;
}

export function setProposal(next: AiProposal): void {
  proposal = next;
}

export function clearProposal(): void {
  proposal = null;
}

export function getRunningActionId(): string | null {
  return runningActionId;
}

export function setRunningActionId(id: string | null): void {
  runningActionId = id;
}

/** Test isolation. */
export function resetStore(): void {
  proposal = null;
  runningActionId = null;
}
