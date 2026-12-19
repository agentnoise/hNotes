import { describe, it, expect } from 'vitest';
import type { PluginSettingDef } from '@app-types/index';
import {
  isSecretKey,
  initialFormValues,
  splitForSave,
  missingRequired,
  listSecretKey,
  newListItem,
  parseListItems,
} from './pluginSettings';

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

describe('§81 list settings', () => {
  const list: PluginSettingDef = {
    key: 'printers',
    label: 'Printers',
    type: 'list',
    fields: [
      { key: 'name', label: 'Name', type: 'string', required: true },
      { key: 'port', label: 'Port', type: 'number', default: 7125 },
      { key: 'api_key', label: 'API key', type: 'string', secret: true, required: true },
    ],
  };
  const ldefs = [list];

  it('treats an item secret field as a secret key, and nothing else in the list', () => {
    expect(isSecretKey(ldefs, listSecretKey('printers', 'api_key', 'p1'))).toBe(true);
    expect(isSecretKey(ldefs, 'printers.name:p1')).toBe(false);
    expect(isSecretKey(ldefs, 'printers.api_key')).toBe(false);
    expect(isSecretKey(ldefs, 'printers')).toBe(false);
  });

  it('starts an empty list, and new items get an id and field defaults but no secrets', () => {
    expect(initialFormValues(ldefs, undefined)).toEqual({ printers: '[]' });
    const item = newListItem(list);
    expect(item.id).toMatch(/^[0-9a-f]{12}$/);
    expect(item).toMatchObject({ name: '', port: '7125' });
    expect('api_key' in item).toBe(false);
  });

  it('reads only well-formed items', () => {
    expect(parseListItems('[{"id":"a","name":"A","port":7125},{"name":"no id"},3]')).toEqual([
      { id: 'a', name: 'A', port: '7125' },
    ]);
    expect(parseListItems('{')).toEqual([]);
    expect(parseListItems('{"id":"a"}')).toEqual([]);
  });

  it('sends item secrets as secrets and the list as a setting', () => {
    const values = {
      printers: '[{"id":"p1","name":"Voron"}]',
      'printers.api_key:p1': 'k1',
      'printers.api_key:p2': '',
    };
    expect(splitForSave(ldefs, values)).toEqual({
      settings: { printers: '[{"id":"p1","name":"Voron"}]' },
      secrets: { 'printers.api_key:p1': 'k1' },
    });
  });

  it('checks required fields per item, counting a saved secret as filled', () => {
    const values = { printers: '[{"id":"p1","name":"Voron"},{"id":"p2","name":""}]' };
    expect(missingRequired(ldefs, values, [])?.label).toBe('Printers 1: API key');
    expect(missingRequired(ldefs, values, ['printers.api_key:p1'])?.label).toBe('Printers 2: Name');
    const ok = { printers: '[{"id":"p1","name":"Voron"}]', 'printers.api_key:p1': 'typed' };
    expect(missingRequired(ldefs, ok, [])).toBeNull();
  });
});
