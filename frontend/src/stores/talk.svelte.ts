/**
 * Talk store — questions to the chat in the Notebook layout: beside a
 * paragraph (`MarginAsk`) and on a page of their own (`TalkPage`). The
 * conversations themselves are in `@stores/aiChat.svelte`.
 */
import type { Message } from '@app-types/index';
import { getLastFocusedEditor } from '@stores/logToProject.svelte';
import {
  addContextNote,
  clearContextNotes,
  createNewConversation,
  getActiveConversationId,
  getConversations,
  getError,
  getIsStreaming,
  getMessages,
  leaveConversation,
  loadConversations,
  renameConversation,
  selectConversation,
  sendMessage,
} from '@stores/aiChat.svelte';
import { getConfig } from '@stores/aiConfig.svelte';
import { isOnePage, closeLeaf, openLeaf, turnTo } from '@stores/notebook.svelte';
import { getActiveTab } from '@stores/tabs.svelte';
import { showToast } from '@stores/toast.svelte';
import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
import { askAbout, askFurther, keepAnswer, shorten, type KeptAnswer } from '@utils/marginNotes';

/** The model picked for the next questions; '' for the one in Settings. */
let model = $state('');
/** What is typed on the conversation page but not asked yet. */
let draft = $state('');
/** The kept answer that the next question goes on from. */
let seed = $state.raw<KeptAnswer | null>(null);

export function getModel(): string {
  return model;
}
export function setModel(next: string): void {
  model = next;
}
export function getDraft(): string {
  return draft;
}
export function setDraft(next: string): void {
  draft = next;
}
export function getSeed(): KeptAnswer | null {
  return seed;
}

const root = (): string | undefined => getActiveWorkspace()?.root_path;

/** Start a conversation named after its first question. */
async function start(question: string): Promise<boolean> {
  const id = await createNewConversation(model || getConfig()?.model || 'llama3.2', root());
  if (!id) return false;
  const title = shorten(question);
  if (title) await renameConversation(id, title, root());
  return true;
}

const lastAnswer = (messages: Message[]): string | null => {
  const last = messages.at(-1);
  return last?.role === 'assistant' && last.content.trim() ? last.content : null;
};

/** Ask about a passage of a note, for the margin. The answer, or null when
 *  none came (`getError` may say why). */
export async function askAside(note: string, passage: string, question: string): Promise<string | null> {
  if (getIsStreaming()) return null;
  seed = null;
  if (!(await start(question))) return null;
  clearContextNotes();
  addContextNote(note);
  await sendMessage(askAbout(passage, question, true), root(), model || undefined);
  return getError() ? null : lastAnswer(getMessages());
}

/** Ask on the conversation page: the open conversation, or a new one. */
export async function ask(question: string): Promise<boolean> {
  if (!question.trim() || getIsStreaming()) return false;
  const from = seed;
  if (!getActiveConversationId()) {
    if (!(await start(from?.question || question))) return false;
  }
  if (from?.note) addContextNote(from.note);
  seed = null;
  await sendMessage(from ? askFurther(from, question) : question, root(), model || undefined);
  return true;
}

/** Leave the open conversation, for a new question or an earlier one. */
export function newQuestion(): void {
  seed = null;
  leaveConversation();
}

/** Go on from a kept answer: in the conversation it came from, or else in a
 *  new one that starts with it. */
export async function askMore(kept: KeptAnswer): Promise<void> {
  if (!getIsStreaming()) {
    newQuestion();
    await loadConversations(root());
    const same = kept.question ? getConversations().find((c) => c.title === kept.question) : undefined;
    if (same) await selectConversation(same.id, root());
    if (!same || getError() || !getMessages().length) {
      newQuestion();
      seed = kept;
    }
  }
  openLeaf('chat');
}

/** The page with the earlier conversations. */
export function openConversations(): void {
  newQuestion();
  openLeaf('chat');
}

/** Keep an answer in the open note, beside the passage it is about. */
export function keepInOpenNote(asked: string, answer: string): void {
  const open = getLastFocusedEditor();
  if (!open || open.path !== getActiveTab()) {
    showToast('Open the note to keep this in, then try again.');
    return;
  }
  const { beside, pos } = keepAnswer(open.editor, asked, answer);
  if (isOnePage()) {
    closeLeaf();
    turnTo('right');
  }
  requestAnimationFrame(() => {
    const dom = open.editor.isDestroyed ? null : open.editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'nearest' });
  });
  const words = beside.length > 40 ? `${beside.slice(0, 40).trimEnd()}…` : beside;
  showToast(words ? `Kept beside “${words}”` : 'Kept in the note');
}

/** Reset store state (for test isolation) */
export function resetStore(): void {
  model = '';
  draft = '';
  seed = null;
}
