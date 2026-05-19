import type { CreateEmojiSetRequest, EmojiGroup, EmojiSetSummary } from '@app-types/index';

export type ValidationResult =
  | { valid: true; data: CreateEmojiSetRequest }
  | { valid: false; error: string };

export function checkIdConflict(id: string, summaries: EmojiSetSummary[]): string | null {
  const existing = summaries.find((s) => s.id === id);
  if (existing) {
    return `A pack with ID '${id}' already exists. Choose a different ID or delete the existing pack first.`;
  }
  return null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

function isArray(v: unknown): v is unknown[] {
  return Array.isArray(v);
}

export function validateEmojiSetJson(data: unknown): ValidationResult {
  if (!isObject(data)) {
    return { valid: false, error: 'Invalid JSON: expected an object' };
  }

  if (!isString(data.id)) {
    return { valid: false, error: "Missing or invalid required field: 'id' must be a non-empty string" };
  }

  const id = data.id.trim();
  if (!id) {
    return { valid: false, error: "Missing required field: 'id' cannot be empty" };
  }

  if (id === 'default') {
    return { valid: false, error: "Pack ID 'default' is reserved" };
  }

  if (id.includes('/') || id.includes('\\')) {
    return { valid: false, error: "Pack ID cannot contain '/' or '\\'" };
  }

  if (id.includes('..')) {
    return { valid: false, error: "Pack ID cannot contain '..'" };
  }

  if (id.includes('\0')) {
    return { valid: false, error: "Pack ID cannot contain null bytes" };
  }

  if (!isString(data.name)) {
    return { valid: false, error: "Missing or invalid required field: 'name' must be a non-empty string" };
  }

  const name = data.name.trim();
  if (!name) {
    return { valid: false, error: "Missing required field: 'name' cannot be empty" };
  }

  if (!isArray(data.groups)) {
    return { valid: false, error: "Missing or invalid required field: 'groups' must be an array" };
  }

  if (data.groups.length === 0) {
    return { valid: false, error: "Field 'groups' must contain at least one group" };
  }

  const groups: EmojiGroup[] = [];
  for (let i = 0; i < data.groups.length; i++) {
    const group = data.groups[i];
    if (!isObject(group)) {
      return { valid: false, error: `Group at index ${i} must be an object` };
    }
    if (!isString(group.name) || !(group.name as string).trim()) {
      return { valid: false, error: `Group at index ${i} must have a 'name' string` };
    }
    if (!isArray(group.emoji)) {
      return { valid: false, error: `Group at index ${i} must have an 'emoji' array` };
    }
    const emojis: string[] = [];
    for (let j = 0; j < (group.emoji as unknown[]).length; j++) {
      const emoji = (group.emoji as unknown[])[j];
      if (!isString(emoji)) {
        return { valid: false, error: `Emoji at group ${i}, index ${j} must be a string` };
      }
      emojis.push(emoji);
    }
    groups.push({ name: (group.name as string).trim(), emoji: emojis });
  }

  return {
    valid: true,
    data: { id, name, groups },
  };
}

export async function importFromFile(file: File): Promise<ValidationResult> {
  let text: string;
  try {
    text = await readFileAsText(file);
  } catch {
    return { valid: false, error: 'Failed to read file' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { valid: false, error: 'Invalid JSON: could not parse the file content' };
  }

  return validateEmojiSetJson(parsed);
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

export async function importFromUrl(url: string): Promise<ValidationResult> {
  const trimmed = url.trim();

  if (trimmed.match(/^javascript:/i) || trimmed.match(/^data:/i) || trimmed.match(/^vbscript:/i)) {
    return { valid: false, error: "Invalid URL: unsafe protocol" };
  }

  if (!trimmed.match(/^https?:\/\//i)) {
    return { valid: false, error: "Invalid URL: must start with http:// or https://" };
  }

  let response: Response;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    response = await fetch(trimmed, { signal: controller.signal });
    clearTimeout(timeoutId);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { valid: false, error: 'URL fetch timed out' };
    }
    return { valid: false, error: `Failed to fetch URL: ${err instanceof Error ? err.message : 'network error'}` };
  }

  if (!response.ok) {
    return { valid: false, error: `Failed to fetch URL: ${response.status} ${response.statusText}` };
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    return { valid: false, error: 'Failed to read URL response' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { valid: false, error: 'Invalid JSON: URL did not return valid JSON' };
  }

  return validateEmojiSetJson(parsed);
}