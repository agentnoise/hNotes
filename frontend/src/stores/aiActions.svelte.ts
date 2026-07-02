/**
 * §63 AI Note Actions — the action registry.
 *
 * A small, extensible set of one-shot "AI actions" that read the current note
 * and propose a change (never mutate silently — see the runner + proposal UI).
 * Built-ins are seeded here with default prompts; the user can enable/disable
 * each and edit its prompt (persisted to localStorage, global — not per note).
 * The prompt being editable *data* (not hardcoded) is what makes this a stub
 * others can extend.
 *
 * v1 outputs target frontmatter only, so applying a proposal never has to
 * surgically edit the TipTap body. Richer outputs (summary section, wikilinks)
 * are phase 2.
 */
import { safeGetItem, safeSetItem } from '@utils/storage';

/** Where an action's result is written when applied. */
export type AiActionOutput = 'tags' | 'summary-attr';

/** Immutable definition of a built-in action. */
export interface AiActionDef {
  id: string;
  label: string;
  description: string;
  /** Emoji shown in the palette/menu. */
  icon: string;
  output: AiActionOutput;
  /** Default system prompt — the editable bit that makes actions extensible. */
  defaultPrompt: string;
}

/** A resolved action = definition merged with the user's overrides. */
export interface AiAction extends AiActionDef {
  enabled: boolean;
  /** Effective prompt (user override if set, else the default). */
  prompt: string;
}

/** Per-action user overrides persisted to localStorage. */
interface AiActionOverride {
  enabled?: boolean;
  prompt?: string;
}

const STORAGE_KEY = 'hnotes-ai-actions';

/** The built-in stub actions. */
export const BUILTIN_ACTIONS: readonly AiActionDef[] = [
  {
    id: 'auto-tag',
    label: 'Auto-tag note',
    description: 'Suggest topical tags for the note’s frontmatter',
    icon: '🏷️',
    output: 'tags',
    defaultPrompt:
      'You suggest topical tags for a note. Read the note and return 3–7 short, ' +
      'lowercase tags that capture its topics. Reply with only the tags as a ' +
      'comma-separated list — no commentary, no “#”.',
  },
  {
    id: 'auto-summarize',
    label: 'Summarize note',
    description: 'Generate a one–two sentence summary into a `summary` attribute',
    icon: '📋',
    output: 'summary-attr',
    defaultPrompt:
      'Summarize the note in one or two clear sentences capturing its main ' +
      'point. Reply with only the summary text — no preamble.',
  },
];

/** Overrides map, loaded lazily from localStorage. */
let overrides = $state<Record<string, AiActionOverride>>(loadOverrides());

function loadOverrides(): Record<string, AiActionOverride> {
  const raw = safeGetItem(STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persist(): void {
  safeSetItem(STORAGE_KEY, JSON.stringify(overrides));
}

/** Resolve a definition + its override into a live action. */
function resolve(def: AiActionDef): AiAction {
  const o = overrides[def.id] ?? {};
  return {
    ...def,
    enabled: o.enabled ?? true,
    prompt: o.prompt ?? def.defaultPrompt,
  };
}

/** All actions (built-ins merged with overrides). */
export function getActions(): AiAction[] {
  return BUILTIN_ACTIONS.map(resolve);
}

/** Only the enabled actions. */
export function getEnabledActions(): AiAction[] {
  return getActions().filter((a) => a.enabled);
}

/** A single action by id, or null. */
export function getAction(id: string): AiAction | null {
  const def = BUILTIN_ACTIONS.find((d) => d.id === id);
  return def ? resolve(def) : null;
}

/** Whether an action is currently enabled. */
export function isActionEnabled(id: string): boolean {
  return getAction(id)?.enabled ?? false;
}

function mutate(id: string, patch: AiActionOverride): void {
  overrides = { ...overrides, [id]: { ...overrides[id], ...patch } };
  persist();
}

export function setActionEnabled(id: string, enabled: boolean): void {
  mutate(id, { enabled });
}

/** Set a custom prompt (empty/whitespace clears the override → back to default). */
export function setActionPrompt(id: string, prompt: string): void {
  if (!prompt.trim()) {
    resetActionPrompt(id);
    return;
  }
  mutate(id, { prompt });
}

/** Clear a prompt override, restoring the built-in default. */
export function resetActionPrompt(id: string): void {
  const next = { ...overrides };
  if (next[id]) {
    const { prompt: _drop, ...rest } = next[id];
    next[id] = rest;
    overrides = next;
    persist();
  }
}

/** Whether an action's prompt differs from its default (drives "Reset"). */
export function isPromptCustomized(id: string): boolean {
  return typeof overrides[id]?.prompt === 'string';
}

/** Test isolation: clear all overrides in memory + storage. */
export function resetStore(): void {
  overrides = {};
  persist();
}
