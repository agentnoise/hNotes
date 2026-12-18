import { describe, it, expect } from 'vitest';
import type { PluginSettingDef } from '@app-types/index';
import { isSecretKey, initialFormValues, splitForSave, missingRequired } from './pluginSettings';

const defs: PluginSettingDef[] = [
  { key: 'db_path', label: 'Database', type: 'string', default: 'prints', required: true },
  { key: 'verbose', label: 'Verbose', type: 'boolean' },
  { key: 'api_key', label: 'API key', type: 'string', secret: true, required: true },
];

describe('isSecretKey', () => {
  it('matches secret settings and their items', () => {
    expect(isSecretKey(defs, 'api_key')).toBe(true);
    expect(isSecretKey(defs, 'api_key:printer-2')).toBe(true);
    expect(isSecretKey(defs, 'db_path')).toBe(false);
    expect(isSecretKey(defs, 'api_keys')).toBe(false);
  });
});

describe('initialFormValues', () => {
  it('uses stored values, then defaults, and keeps secrets empty', () => {
    expect(initialFormValues(defs, { db_path: 'mine', api_key: 'leaked?' })).toEqual({
      db_path: 'mine',
      verbose: 'false',
      api_key: '',
    });
    expect(initialFormValues(defs, undefined).db_path).toBe('prints');
  });
});

describe('splitForSave', () => {
  it('sends typed secrets separately and skips blank ones', () => {
    expect(splitForSave(defs, { db_path: 'x', verbose: 'true', api_key: 'tok' })).toEqual({
      settings: { db_path: 'x', verbose: 'true' },
      secrets: { api_key: 'tok' },
    });
    expect(splitForSave(defs, { db_path: 'x', api_key: '  ' }).secrets).toEqual({});
  });
});

describe('missingRequired', () => {
  it('counts a saved secret as filled', () => {
    expect(missingRequired(defs, { db_path: 'x', api_key: '' }, [])?.key).toBe('api_key');
    expect(missingRequired(defs, { db_path: 'x', api_key: '' }, ['api_key'])).toBeNull();
    expect(missingRequired(defs, { db_path: ' ', api_key: 'k' }, [])?.key).toBe('db_path');
  });
});
