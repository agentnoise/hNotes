// §79 — plugin settings form helpers. Plugins are configured per workspace;
// settings marked `secret` in the manifest are kept on the server and never
// sent back, so the form shows them empty ("saved" when set) and only sends
// what the user typed.
//
// §81 — `list` settings: the value is a JSON array of items, each with an
// `id` and the list's non-secret fields. A secret field of an item is its own
// form value under `<list>.<field>:<item id>` (the server's secret key), so
// the save path is the same as for any other secret.

import type { PluginSettingDef } from '@app-types/index';

export type ListItem = { id: string } & Record<string, string>;

/** The secret key of field `field` of item `id` in list setting `list`. */
export function listSecretKey(list: string, field: string, id: string): string {
  return `${list}.${field}:${id}`;
}

/** Whether `key` is a secret setting, a `<key>:<suffix>` item of one, or a
 *  secret field of a list item (`<list>.<field>:<id>`). */
export function isSecretKey(defs: PluginSettingDef[], key: string): boolean {
  const base = key.split(':', 1)[0];
  const dot = base.indexOf('.');
  if (dot >= 0) {
    if (!key.includes(':')) return false;
    const list = defs.find((d) => d.type === 'list' && d.key === base.slice(0, dot));
    const field = base.slice(dot + 1);
    return !!list?.fields?.some((f) => f.secret && f.key === field);
  }
  return defs.some((d) => d.secret && d.key === base);
}

/** The items of a list setting's value; [] when it isn't a valid list.
 *  Field values are kept as strings (the form's wire format). */
export function parseListItems(value: string | undefined): ListItem[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v))
      .filter((v) => typeof v.id === 'string' && v.id !== '')
      .map((v) => {
        const item: Record<string, string> = {};
        for (const [k, x] of Object.entries(v)) {
          item[k] = typeof x === 'string' ? x : JSON.stringify(x);
        }
        return item as ListItem;
      });
  } catch {
    return [];
  }
}

/** A new list item: a fresh id and each field's default (secret fields are
 *  separate form values, not part of the item). */
export function newListItem(def: PluginSettingDef): ListItem {
  const item: Record<string, string> = { id: randomItemId() };
  for (const f of def.fields ?? []) {
    if (f.secret) continue;
    item[f.key] = f.default !== undefined && f.default !== null
      ? String(f.default)
      : f.type === 'boolean' ? 'false' : '';
  }
  return item as ListItem;
}

function randomItemId(): string {
  // crypto.randomUUID needs a secure context; a LAN deploy is plain HTTP.
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Initial form values: stored settings, else manifest defaults. Secret
 *  fields always start empty (their values never reach the client). */
export function initialFormValues(
  defs: PluginSettingDef[],
  stored: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const def of defs) {
    if (def.secret) {
      out[def.key] = '';
    } else if (stored?.[def.key] !== undefined) {
      out[def.key] = stored[def.key];
    } else if (def.default !== undefined && def.default !== null) {
      out[def.key] = String(def.default);
    } else if (def.type === 'boolean') {
      out[def.key] = 'false';
    } else if (def.type === 'list') {
      out[def.key] = '[]';
    } else {
      out[def.key] = '';
    }
  }
  return out;
}

/** Split form values into plain settings and secrets to send. A blank
 *  secret field means "keep the saved one", so it isn't sent. */
export function splitForSave(
  defs: PluginSettingDef[],
  values: Record<string, string>,
): { settings: Record<string, string>; secrets: Record<string, string> } {
  const settings: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (isSecretKey(defs, key)) {
      if (value.trim() !== '') secrets[key] = value;
    } else {
      settings[key] = value;
    }
  }
  return { settings, secrets };
}

/** The first required field left empty, or null. A required secret counts
 *  as filled when one is already saved. For a list, each item's required
 *  fields are checked; the label names the item. */
export function missingRequired(
  defs: PluginSettingDef[],
  values: Record<string, string>,
  secretsSet: string[],
): PluginSettingDef | null {
  for (const def of defs) {
    if (def.type === 'list') {
      const items = parseListItems(values[def.key]);
      for (const [i, item] of items.entries()) {
        for (const f of def.fields ?? []) {
          if (!f.required) continue;
          const key = f.secret ? listSecretKey(def.key, f.key, item.id) : null;
          const v = key ? values[key] ?? '' : item[f.key] ?? '';
          if (v.trim() !== '') continue;
          if (key && secretsSet.includes(key)) continue;
          return { ...f, label: `${def.label} ${i + 1}: ${f.label}` };
        }
      }
      continue;
    }
    if (!def.required) continue;
    const v = values[def.key] ?? '';
    if (v.trim() !== '') continue;
    if (def.secret && secretsSet.includes(def.key)) continue;
    return def;
  }
  return null;
}
