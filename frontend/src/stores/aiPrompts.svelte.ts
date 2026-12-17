/**
 * §63 — Custom AI prompt buttons.
 *
 * A user-managed library of reusable prompts. Each is rendered as a button in
 * the AI chat panel; clicking it sends the prompt (plus the editor selection,
 * or the current note) into the chat. Fully CRUD-able and saved per workspace
 * (`.hnotes/config/ai-prompts.json`, via `@stores/workspaceConfig.svelte`).
 * Seeded with a few starter prompts the user can edit or delete.
 */
import { registerConfigBinding, setConfigDoc, readLegacyJson } from './workspaceConfig.svelte';

export interface ChatPrompt {
  id: string;
  label: string;
  prompt: string;
}

/** Workspace config document name. */
export const CONFIG_NAME = 'ai-prompts';
/** Where this browser kept the prompts before they moved into the workspace. */
const LEGACY_STORAGE_KEY = 'hnotes-ai-prompts';

/** Starter prompts (editable/deletable like any other). */
const DEFAULT_PROMPTS: readonly ChatPrompt[] = [
  {
    id: 'summarize',
    label: 'Summarize',
    prompt: 'Summarize the following concisely, capturing the key points and main ideas.',
  },
  {
    id: 'improve',
    label: 'Improve writing',
    prompt:
      'Improve the writing quality of the following — fix grammar, improve clarity ' +
      'and flow. Return only the improved text.',
  },
  {
    id: 'explain',
    label: 'Explain',
    prompt: 'Explain the following clearly and simply, as if to a smart beginner.',
  },
];

let prompts = $state<ChatPrompt[]>(DEFAULT_PROMPTS.map((p) => ({ ...p })));

/** A stored value → prompts (defaults when missing or not a list). */
function fromStored(value: unknown): ChatPrompt[] {
  if (!Array.isArray(value)) return DEFAULT_PROMPTS.map((p) => ({ ...p }));
  // Keep only well-formed entries.
  return value.filter(
    (p): p is ChatPrompt =>
      !!p && typeof p.id === 'string' && typeof p.label === 'string' && typeof p.prompt === 'string',
  );
}

registerConfigBinding({
  name: CONFIG_NAME,
  apply: (value) => {
    prompts = fromStored(value);
  },
  readLegacy: () => readLegacyJson(LEGACY_STORAGE_KEY),
});

function persist(): void {
  setConfigDoc(CONFIG_NAME, prompts);
}

/** All prompts, in order. */
export function getChatPrompts(): ChatPrompt[] {
  return prompts;
}

/** Enabled/usable prompts to render as buttons (label + prompt non-empty). */
export function getUsableChatPrompts(): ChatPrompt[] {
  return prompts.filter((p) => p.label.trim() && p.prompt.trim());
}

/** Add a new prompt; returns it. Empty label/prompt are trimmed but allowed
 *  (the editor UI can hold an in-progress entry). */
export function addChatPrompt(label = '', prompt = ''): ChatPrompt {
  const created: ChatPrompt = {
    id: crypto.randomUUID(),
    label: label.trim(),
    prompt: prompt.trim(),
  };
  prompts = [...prompts, created];
  persist();
  return created;
}

/** Update a prompt's label and/or prompt text. */
export function updateChatPrompt(id: string, patch: Partial<Omit<ChatPrompt, 'id'>>): void {
  prompts = prompts.map((p) => (p.id === id ? { ...p, ...patch } : p));
  persist();
}

/** Delete a prompt. */
export function deleteChatPrompt(id: string): void {
  prompts = prompts.filter((p) => p.id !== id);
  persist();
}

/** Restore the seeded starter prompts (replaces the current list). */
export function resetChatPromptsToDefaults(): void {
  prompts = DEFAULT_PROMPTS.map((p) => ({ ...p }));
  persist();
}

/** Test isolation. */
export function resetStore(): void {
  prompts = DEFAULT_PROMPTS.map((p) => ({ ...p }));
}
