// §79 — plugin settings form helpers. Plugins are configured per workspace;
// settings marked `secret` in the manifest are kept on the server and never
// sent back, so the form shows them empty ("saved" when set) and only sends
// what the user typed.

import type { PluginSettingDef } from '@app-types/index';

/** Whether `key` is a secret setting (or a `<key>:<suffix>` item of one). */
export function isSecretKey(defs: PluginSettingDef[], key: string): boolean {
  const base = key.split(':', 1)[0];
  return defs.some((d) => d.secret && d.key === base);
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
 *  as filled when one is already saved. */
export function missingRequired(
  defs: PluginSettingDef[],
  values: Record<string, string>,
  secretsSet: string[],
): PluginSettingDef | null {
  for (const def of defs) {
    if (!def.required) continue;
    const v = values[def.key] ?? '';
    if (v.trim() !== '') continue;
    if (def.secret && secretsSet.includes(def.key)) continue;
    return def;
  }
  return null;
}
