/**
 * AI slash command action implementations for the hnotes TipTap editor.
 *
 * Provides five AI-powered slash commands:
 * - /ask — Ask a question about selected text
 * - /write — Generate content from a prompt
 * - /summarize — Summarize selected text
 * - /improve — Improve writing quality of selected text
 * - /translate — Translate selected text to another language
 *
 * All commands use the non-streaming POST /api/v1/ai/complete endpoint.
 */

import type { Editor } from '@tiptap/core';
import { complete } from '@api/ai';
import { ApiRequestError } from '@api/client';
import { getIsConfigured, getConfig, loadConfig } from '@stores/aiConfig.svelte';
import { openPromptModal } from '@stores/aiPromptModal.svelte';
import { showToast } from '@stores/toast.svelte';
import { requestOpenSettings } from '@stores/settings.svelte';
import { setAiSlashLoading } from '@stores/aiSlashLoading.svelte';

export { getAiSlashLoading } from '@stores/aiSlashLoading.svelte';

/** System prompts for each AI slash command */
export const SYSTEM_PROMPTS: Record<string, string> = {
  ask: 'Answer the following question about the provided text. Be concise and accurate.',
  write: 'Generate content based on the user\'s prompt. If there is selected text, use it as context for what to write.',
  summarize: 'Summarize the following text concisely. Capture the key points and main ideas.',
  improve: 'Improve the writing quality of the following text. Fix grammar, improve clarity, and enhance style. Return only the improved text without explanation.',
  translate: 'Translate the following text. The user will specify the target language. Return only the translated text.',
};

/** The placeholder text inserted while AI is thinking */
const AI_THINKING_PLACEHOLDER = '✨ Thinking…';

/**
 * Insert a "✨ Thinking…" placeholder at the current selection.
 * Returns the position where the placeholder starts so we can replace it later.
 */
function insertThinkingPlaceholder(editor: Editor): number {
  const { from } = editor.state.selection;
  if (from === editor.state.selection.to) {
    editor.chain().focus().insertContent(`<p>${AI_THINKING_PLACEHOLDER}</p>`).run();
  } else {
    editor.chain().focus().deleteSelection().insertContent(`<p>${AI_THINKING_PLACEHOLDER}</p>`).run();
  }
  return from;
}

/**
 * Find and remove the "✨ Thinking…" placeholder from the editor.
 * Returns true if the placeholder was found and removed.
 */
function removeThinkingPlaceholder(editor: Editor): boolean {
  const { doc } = editor.state;
  let found = false;

  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.isText && node.text?.includes(AI_THINKING_PLACEHOLDER)) {
      const text = node.text!;
      const index = text.indexOf(AI_THINKING_PLACEHOLDER);
      if (index !== -1) {
        const from = pos + index;
        const to = from + AI_THINKING_PLACEHOLDER.length;
        editor.chain().focus().deleteRange({ from, to }).run();
        found = true;
        return false;
      }
    }
  });

  return found;
}

/**
 * Check if AI is configured. If the config hasn't been loaded yet,
 * loads it first. If still not configured, shows an error toast
 * and opens Settings → AI.
 * Returns true if configured, false otherwise.
 */
async function ensureConfigured(): Promise<boolean> {
  let config = getConfig();
  if (config === null) {
    await loadConfig();
    config = getConfig();
  }
  if (!getIsConfigured()) {
    showToast('AI is not configured. Open Settings → AI to set up a provider.');
    requestOpenSettings('ai');
    return false;
  }
  return true;
}

/**
 * Get selected text from the editor, or entire note content
 * if no selection exists.
 */
function getSelectedText(editor: Editor): string {
  const { from, to } = editor.state.selection;
  if (from === to) {
    return editor.state.doc.textContent;
  }
  return editor.state.doc.textBetween(from, to, '\n');
}

/**
 * Core AI completion function.
 * 1. Checks if AI is configured
 * 2. Shows loading state
 * 3. Calls POST /api/v1/ai/complete
 * 4. Replaces selection with response (or inserts at cursor)
 * 5. Handles errors with toast messages
 */
async function completeAI(
  editor: Editor,
  systemPrompt: string,
  userPrompt: string,
  selectedText?: string,
): Promise<void> {
  const config = getConfig();
  const model = config?.model || undefined;

  setAiSlashLoading(true);
  insertThinkingPlaceholder(editor);

  try {
    const response = await complete({
      prompt: userPrompt,
      system: systemPrompt,
      selected_text: selectedText,
      model,
    });

    const content = response.content;
    removeThinkingPlaceholder(editor);

    if (!content) {
      showToast('AI returned an empty response.');
      return;
    }

    editor.chain().focus().insertContent(content).run();
  } catch (e) {
    removeThinkingPlaceholder(editor);
    if (e instanceof ApiRequestError) {
      if (e.status === 400) {
        showToast('AI is not configured. Open Settings → AI to set up a provider.');
        requestOpenSettings('ai');
      } else if (e.status === 504) {
        showToast('AI request timed out. Try again or use a smaller model.');
      } else if (e.status === 404) {
        showToast('Model not found. It may need to be pulled first.');
      } else {
        showToast(`AI error: ${e.body?.error ?? e.message}`);
      }
    } else {
      const errorMessage = e instanceof Error ? e.message : 'AI completion failed';
      showToast(`AI error: ${errorMessage}`);
    }
  } finally {
    setAiSlashLoading(false);
  }
}

/**
 * /ask — Ask a question about selected text.
 * Prompts the user for a question, then sends it with the selected text as context.
 */
export async function aiAskAction(editor: Editor): Promise<void> {
  if (!(await ensureConfigured())) return;

  const question = await openPromptModal({
    title: 'Ask AI',
    message: 'What would you like to ask about the selected text?',
    placeholder: 'Type your question...',
    submitLabel: 'Ask',
  });

  if (!question) return;

  const selectedText = getSelectedText(editor);
  await completeAI(editor, SYSTEM_PROMPTS.ask, question, selectedText);
}

/**
 * /write — Generate content from a prompt.
 * Prompts the user for what to write, then generates content.
 */
export async function aiWriteAction(editor: Editor): Promise<void> {
  if (!(await ensureConfigured())) return;

  const prompt = await openPromptModal({
    title: 'Write with AI',
    message: 'What would you like AI to write?',
    placeholder: 'Describe what you want to write...',
    submitLabel: 'Write',
  });

  if (!prompt) return;

  const selectedText = getSelectedText(editor);
  await completeAI(editor, SYSTEM_PROMPTS.write, prompt, selectedText);
}

/**
 * /summarize — Summarize selected text.
 * Works immediately without a prompt (uses selected text or full note).
 */
export async function aiSummarizeAction(editor: Editor): Promise<void> {
  if (!(await ensureConfigured())) return;

  const selectedText = getSelectedText(editor);
  await completeAI(editor, SYSTEM_PROMPTS.summarize, 'Summarize this text', selectedText);
}

/**
 * /improve — Improve writing quality of selected text.
 * Works immediately without a prompt.
 */
export async function aiImproveAction(editor: Editor): Promise<void> {
  if (!(await ensureConfigured())) return;

  const selectedText = getSelectedText(editor);
  await completeAI(editor, SYSTEM_PROMPTS.improve, 'Improve this text', selectedText);
}

/**
 * /translate — Translate selected text to another language.
 * Prompts the user for the target language.
 */
export async function aiTranslateAction(editor: Editor): Promise<void> {
  if (!(await ensureConfigured())) return;

  const language = await openPromptModal({
    title: 'Translate',
    message: 'Translate selected text to which language?',
    placeholder: 'e.g., French, Spanish, Japanese...',
    submitLabel: 'Translate',
  });

  if (!language) return;

  const selectedText = getSelectedText(editor);
  await completeAI(editor, SYSTEM_PROMPTS.translate, `Translate to ${language}`, selectedText);
}

/** Reset store state (for test isolation) */
export function resetAiSlashStore(): void {
  setAiSlashLoading(false);
}