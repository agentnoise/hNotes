import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  registerPluginSlashCommands,
  unregisterPluginSlashCommands,
  getPluginSlashCommands,
  filterSlashCommands,
  SLASH_COMMANDS,
} from '@utils/slashCommandItems';
import type { SlashCommandItem } from '@utils/slashCommandItems';

const mockAction = vi.fn();

const pluginCommand: SlashCommandItem = {
  label: 'Plugin Test',
  description: 'A test plugin command',
  icon: '🧩',
  id: 'plugin:test-plugin:test-cmd',
  action: mockAction,
};

describe('slashCommandItems plugin integration', () => {
  beforeEach(() => {
    unregisterPluginSlashCommands('test-plugin');
    mockAction.mockClear();
  });

  it('starts with no plugin commands', () => {
    expect(getPluginSlashCommands()).toEqual([]);
  });

  it('registers plugin slash commands', () => {
    registerPluginSlashCommands('test-plugin', [pluginCommand]);
    const cmds = getPluginSlashCommands();
    expect(cmds).toHaveLength(1);
    expect(cmds[0].id).toBe('plugin:test-plugin:test-cmd');
  });

  it('unregisters plugin slash commands', () => {
    registerPluginSlashCommands('test-plugin', [pluginCommand]);
    expect(getPluginSlashCommands()).toHaveLength(1);
    unregisterPluginSlashCommands('test-plugin');
    expect(getPluginSlashCommands()).toEqual([]);
  });

  it('replaces commands when re-registering same plugin', () => {
    registerPluginSlashCommands('test-plugin', [pluginCommand]);
    const newCmd: SlashCommandItem = {
      label: 'New Command',
      description: 'Replaced',
      icon: '🔧',
      id: 'plugin:test-plugin:new-cmd',
      action: vi.fn(),
    };
    registerPluginSlashCommands('test-plugin', [newCmd]);
    const cmds = getPluginSlashCommands();
    expect(cmds).toHaveLength(1);
    expect(cmds[0].id).toBe('plugin:test-plugin:new-cmd');
  });

  it('filterSlashCommands includes plugin commands', () => {
    registerPluginSlashCommands('test-plugin', [pluginCommand]);
    const results = filterSlashCommands('plugin');
    expect(results.some((r) => r.id === 'plugin:test-plugin:test-cmd')).toBe(true);
  });

  it('filterSlashCommands includes built-in commands', () => {
    const results = filterSlashCommands('heading');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((r) => r.label.toLowerCase().includes('heading') || r.description.toLowerCase().includes('heading'))).toBe(true);
  });

  it('filterSlashCommands with empty query returns all commands including plugins', () => {
    registerPluginSlashCommands('test-plugin', [pluginCommand]);
    const results = filterSlashCommands('');
    expect(results.length).toBe(SLASH_COMMANDS.length + 1);
  });

  it('handles multiple plugins independently', () => {
    const cmd1: SlashCommandItem = {
      label: 'Cmd 1',
      description: 'First',
      icon: '1️⃣',
      id: 'plugin:plugin-a:cmd1',
      action: vi.fn(),
    };
    const cmd2: SlashCommandItem = {
      label: 'Cmd 2',
      description: 'Second',
      icon: '2️⃣',
      id: 'plugin:plugin-b:cmd2',
      action: vi.fn(),
    };
    registerPluginSlashCommands('plugin-a', [cmd1]);
    registerPluginSlashCommands('plugin-b', [cmd2]);
    expect(getPluginSlashCommands()).toHaveLength(2);
    unregisterPluginSlashCommands('plugin-a');
    expect(getPluginSlashCommands()).toHaveLength(1);
    expect(getPluginSlashCommands()[0].id).toBe('plugin:plugin-b:cmd2');
  });
});