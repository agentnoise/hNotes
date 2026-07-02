/**
 * §63 AI Note Actions — runner, result parsing, and apply.
 *
 * `runAiAction` sends the action's prompt + note body to the existing
 * non-streaming completion endpoint and parses the reply into a proposal.
 * `applyProposal` writes an accepted proposal into the current note's
 * frontmatter (tags / a `summary` attribute) via the note-editor store — body
 * outputs are phase 2. `invokeAiAction` ties it together (config check → run →
 * proposal), reusing the AI config the slash commands already use.
 *
 * `parseTags` / `mergeTags` are pure and unit-tested.
 */
import { complete } from '@api/ai';
import { ApiRequestError } from '@api/client';
import { getConfig, getIsConfigured, loadConfig } from '@stores/aiConfig.svelte';
import { requestOpenSettings } from '@stores/settings.svelte';
import { showToast } from '@stores/toast.svelte';
import { getEditorContent, getBodyContent } from '@stores/noteEditor.svelte';
import { setEditorContent } from '@stores/noteEditor.svelte';
import {
  extractTags,
  setTagsInFrontmatter,
  setFrontmatterKey,
} from '@utils/frontmatter';
import { getAction, type AiAction } from '@stores/aiActions.svelte';
import {
  setProposal,
  setRunningActionId,
  type AiProposal,
} from '@stores/aiActionProposal.svelte';

/** Max tags a single auto-tag run may propose. */
const MAX_TAGS = 12;
/** Max length of a single tag. */
const MAX_TAG_LEN = 40;

/**
 * Parse a model reply into a clean tag list. Tolerant of the shapes models
 * actually emit: a JSON array, a comma-separated line, or a bulleted/numbered
 * list — with stray `#`, quotes, and casing. Spaces become hyphens; results
 * are lowercased, de-duplicated, and capped.
 */
export function parseTags(raw: string): string[] {
  let text = (raw ?? '').trim();
  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr)) text = arr.map(String).join(',');
    } catch {
      // not JSON — fall through to delimiter parsing
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of text.split(/[,\n]/)) {
    const tag = piece
      .replace(/^[\s\-*••\d.)]+/, '') // list bullets / numbering
      .replace(/^["'#]+/, '') // leading quotes / hash
      .replace(/["']+$/, '') // trailing quotes
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-'); // multi-word → hyphenated tag
    if (!tag || tag.length > MAX_TAG_LEN || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Union of existing + added tags, case-insensitively de-duplicated, order-preserving. */
export function mergeTags(existing: string[], added: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of [...existing, ...added]) {
    const key = t.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t.trim());
  }
  return out;
}

/** Run an action against note content and parse the reply into a proposal. */
export async function runAiAction(action: AiAction, noteBody: string): Promise<AiProposal> {
  const config = getConfig();
  const instruction =
    action.output === 'tags' ? 'Suggest tags for this note.' : 'Summarize this note.';
  const res = await complete({
    prompt: instruction,
    system: action.prompt,
    selected_text: noteBody,
    model: config?.model || undefined,
  });
  const raw = res.content ?? '';
  if (action.output === 'tags') {
    return { action, tags: parseTags(raw) };
  }
  return { action, summary: raw.trim() };
}

/** Apply an accepted proposal to the current note's frontmatter. */
export function applyProposal(p: AiProposal): void {
  const content = getEditorContent();
  if (p.action.output === 'tags') {
    const tags = mergeTags(extractTags(content), p.tags ?? []);
    setEditorContent(setTagsInFrontmatter(content, tags), false);
  } else if (p.action.output === 'summary-attr' && p.summary) {
    setEditorContent(setFrontmatterKey(content, 'summary', p.summary), false);
  }
}

/** Ensure AI is configured; otherwise toast + open Settings → AI. */
async function ensureAiConfigured(): Promise<boolean> {
  if (getConfig() === null) await loadConfig();
  if (!getIsConfigured()) {
    showToast('AI is not configured. Open Settings → AI to set up a provider.');
    requestOpenSettings('ai');
    return false;
  }
  return true;
}

/**
 * Run an action by id against the current note and stage a proposal for review.
 * No-ops (with a toast) when the action is unknown/disabled, AI isn't
 * configured, there's no open note, or the model returns nothing usable.
 */
export async function invokeAiAction(id: string): Promise<void> {
  const action = getAction(id);
  if (!action || !action.enabled) return;
  if (!(await ensureAiConfigured())) return;

  const body = getBodyContent();
  if (!body.trim()) {
    showToast('Open a note first to run an AI action.');
    return;
  }

  setRunningActionId(id);
  try {
    const proposal = await runAiAction(action, body);
    if (action.output === 'tags' && !proposal.tags?.length) {
      showToast('No tags were suggested.');
      return;
    }
    if (action.output === 'summary-attr' && !proposal.summary) {
      showToast('No summary was produced.');
      return;
    }
    setProposal(proposal);
  } catch (e) {
    if (e instanceof ApiRequestError) {
      if (e.status === 504) showToast('AI request timed out. Try a smaller model.');
      else if (e.status === 404) showToast('Model not found. It may need to be pulled first.');
      else showToast(`AI error: ${e.body?.error ?? e.message}`);
    } else {
      showToast(`AI error: ${e instanceof Error ? e.message : 'action failed'}`);
    }
  } finally {
    setRunningActionId(null);
  }
}
