<script lang="ts">
  import type { Message } from '@app-types/index';

  interface Props {
    message: Message;
  }

  let { message }: Props = $props();

  const roleLabels: Record<string, string> = {
    user: 'You',
    assistant: 'AI',
    system: 'System',
    tool: 'Tool',
  };

  function formatArguments(args: Record<string, unknown> | null | undefined): string {
    if (args === null || args === undefined) return '';
    if (typeof args === 'string') return args;
    return JSON.stringify(args, null, 2);
  }
</script>

<div class="ai-message" class:user={message.role === 'user'} class:assistant={message.role === 'assistant'} class:system={message.role === 'system'} class:tool={message.role === 'tool'}>
  <div class="message-role">{roleLabels[message.role] ?? message.role}</div>
  {#if message.content}
    <div class="message-content">{message.content}</div>
  {/if}
  {#if message.context_notes && message.context_notes.length > 0}
    <div class="message-context-notes">
      {#each message.context_notes as notePath}
        <span class="context-badge">@{notePath}</span>
      {/each}}
    </div>
  {/if}
  {#if message.tool_calls && message.tool_calls.length > 0}
    <div class="message-tool-calls">
      {#each message.tool_calls as toolCall}
        <div class="tool-call-item">
          <span class="tool-call-name">{toolCall.function.name}</span>
          <pre class="tool-call-args">{formatArguments(toolCall.function.arguments)}</pre>
        </div>
      {/each}}
    </div>
  {/if}
</div>

<style>
  .ai-message {
    padding: 8px 12px;
    border-radius: 8px;
    max-width: 85%;
    font-size: 13px;
    line-height: 1.5;
    word-wrap: break-word;
  }

  .ai-message.user {
    background: var(--color-chat-user-bg, #e5e7eb);
    color: var(--color-text-primary, #374151);
    align-self: flex-end;
    margin-left: auto;
    border-bottom-right-radius: 2px;
  }

  .ai-message.assistant {
    background: var(--color-chat-assistant-bg, #eff6ff);
    color: var(--color-text-primary, #374151);
    align-self: flex-start;
    border-bottom-left-radius: 2px;
  }

  .ai-message.system {
    background: transparent;
    color: var(--color-text-tertiary, #9ca3af);
    text-align: center;
    font-style: italic;
    align-self: center;
    max-width: 95%;
    padding: 4px 0;
  }

  .ai-message.tool {
    background: var(--color-chat-tool-call-bg, rgba(251, 191, 36, 0.1));
    border: 1px solid var(--color-chat-tool-call-border, #fbbf24);
    color: var(--color-text-primary, #374151);
    align-self: flex-start;
  }

  .message-role {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--color-text-tertiary, #9ca3af);
    margin-bottom: 2px;
  }

  .message-content {
    white-space: pre-wrap;
  }

  .message-context-notes {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }

  .context-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--color-chat-context-badge-bg, rgba(99, 102, 241, 0.1));
    color: var(--color-primary, #6366f1);
    font-size: 11px;
    font-weight: 500;
  }

  .message-tool-calls {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
  }

  .tool-call-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
    margin-bottom: 4px;
  }

  .tool-call-name {
    font-weight: 600;
    color: var(--color-warning, #d97706);
  }

  .tool-call-args {
    color: var(--color-text-secondary, #6b7280);
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    margin: 0;
    padding: 4px 6px;
    background: var(--color-surface-secondary, #f9fafb);
    border-radius: 4px;
    max-height: 120px;
    overflow-y: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>