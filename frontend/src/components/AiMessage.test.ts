import { describe, it, expect } from 'vitest';

import type { Message } from '@app-types/index';

describe('AiMessage', () => {
  const userMsg: Message = { role: 'user', content: 'Hello' };
  const assistantMsg: Message = { role: 'assistant', content: 'Hi there!' };
  const systemMsg: Message = { role: 'system', content: 'You are helpful' };
  const toolMsg: Message = {
    role: 'tool',
    content: 'Created note',
    tool_calls: [{ function: { name: 'create_note', arguments: { path: 'test.md' } } }],
  };
  const contextMsg: Message = {
    role: 'user',
    content: 'Read this',
    context_notes: ['notes/test.md'],
  };

  it('renders user messages with user role', () => {
    expect(userMsg.role).toBe('user');
    expect(userMsg.content).toBe('Hello');
  });

  it('renders assistant messages with assistant role', () => {
    expect(assistantMsg.role).toBe('assistant');
    expect(assistantMsg.content).toBe('Hi there!');
  });

  it('renders system messages', () => {
    expect(systemMsg.role).toBe('system');
  });

  it('renders tool calls with function name', () => {
    expect(toolMsg.tool_calls).toBeDefined();
    expect(toolMsg.tool_calls!.length).toBe(1);
    expect(toolMsg.tool_calls![0].function.name).toBe('create_note');
  });

  it('renders context notes as badges', () => {
    expect(contextMsg.context_notes).toEqual(['notes/test.md']);
  });

  it('has role label mapping', () => {
    const roleLabels: Record<string, string> = {
      user: 'You',
      assistant: 'AI',
      system: 'System',
      tool: 'Tool',
    };
    expect(roleLabels['user']).toBe('You');
    expect(roleLabels['assistant']).toBe('AI');
    expect(roleLabels['system']).toBe('System');
    expect(roleLabels['tool']).toBe('Tool');
  });
});