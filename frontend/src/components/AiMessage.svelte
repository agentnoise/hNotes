<script lang="ts">
  import type { Message, ToolCall, ToolCallRound, ToolResult } from '@app-types/index';

  interface Props {
    message: Message;
    /** Keep this answer in the open note (Notebook layout). */
    onKeep?: () => void;
  }

  let { message, onKeep }: Props = $props();

  let expandedRounds = $state<Set<number>>(new Set());
  let thinkingExpanded = $state(false);

  function toggleRound(i: number): void {
    const next = new Set(expandedRounds);
    if (next.has(i)) {
      next.delete(i);
    } else {
      next.add(i);
    }
    expandedRounds = next;
  }

  function toggleThinking(): void {
    thinkingExpanded = !thinkingExpanded;
  }

  function toolSummary(round: ToolCallRound): string {
    const n = round.tool_calls.length;
    return `Used ${n} tool${n !== 1 ? 's' : ''}`;
  }

  function toolCallArg(tc: ToolCall): string {
    const args = tc.function.arguments;
    if (!args) return '';
    const key =
      tc.function.name === 'search_workspace' ? 'query' :
      tc.function.name === 'batch_update_tags' ? 'folder_path' :
      'path';
    const val = args[key];
    return typeof val === 'string' ? val : '';
  }

  function describeToolResult(tr: ToolResult): string {
    if (!tr.success) {
      const err = tr.result['error'];
      return `Error: ${typeof err === 'string' ? err : JSON.stringify(err)}`;
    }
    const r = tr.result;
    switch (tr.name) {
      case 'create_note':
        return `Created ${r['path']}`;
      case 'update_note':
        return `Updated ${r['path']}`;
      case 'search_workspace': {
        const results = r['results'] as unknown[];
        const n = results?.length ?? 0;
        return `Found ${n} result${n !== 1 ? 's' : ''}`;
      }
      case 'update_note_tags': {
        const path = r['path'] as string;
        const tags = r['tags'] as string[];
        return `Tags on ${path} → [${tags?.join(', ') ?? ''}]`;
      }
      case 'update_note_attributes': {
        const path = r['path'] as string;
        const attrs = r['attributes'] as Record<string, string>;
        const keys = Object.keys(attrs ?? {});
        return keys.length
          ? `${path}: set ${keys.join(', ')}`
          : `Updated attributes on ${path}`;
      }
      case 'get_note_info': {
        const path = r['path'] as string;
        const tags = r['tags'] as string[];
        return `${path} — ${tags?.length ?? 0} tag${tags?.length !== 1 ? 's' : ''}`;
      }
      case 'list_folder_notes': {
        const folder = (r['folder'] as string) || 'root';
        const notes = r['notes'] as unknown[];
        const n = notes?.length ?? 0;
        return `${n} note${n !== 1 ? 's' : ''} in ${folder}`;
      }
      case 'batch_update_tags': {
        const updated = (r['updated'] as string[])?.length ?? 0;
        const skipped = (r['skipped'] as string[])?.length ?? 0;
        const failed = (r['failed'] as unknown[])?.length ?? 0;
        return `Updated ${updated}, skipped ${skipped}, failed ${failed}`;
      }
      default:
        return JSON.stringify(r);
    }
  }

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
  {#if message.thinking}
    <div class="message-thinking">
      <button class="thinking-toggle" onclick={toggleThinking} aria-expanded={thinkingExpanded}>
        <span class="thinking-chevron">{thinkingExpanded ? '▾' : '▸'}</span>
        <span class="thinking-label">Thinking</span>
      </button>
      {#if thinkingExpanded}
        <div class="thinking-content">{message.thinking}</div>
      {/if}
    </div>
  {/if}
  {#if message.content}
    <div class="message-content">{message.content}</div>
    {#if onKeep}
      <button type="button" class="message-keep" onclick={onKeep}>Keep in the margin</button>
    {/if}
  {/if}
  {#if message.context_notes && message.context_notes.length > 0}
    <div class="message-context-notes">
      {#each message.context_notes as notePath}
        <span class="context-badge">@{notePath}</span>
      {/each}}
    </div>
  {/if}

  {#if message.rounds && message.rounds.length > 0}
    <div class="message-rounds">
      {#each message.rounds as round, i}
        <div class="tool-round">
          <button class="round-toggle" onclick={() => toggleRound(i)} aria-label="Toggle round {i + 1}">
            <span class="round-chevron">{expandedRounds.has(i) ? '▾' : '▸'}</span>
            <span class="round-label">{toolSummary(round)}</span>
          </button>
          {#if expandedRounds.has(i)}
            <div class="round-details">
              {#each round.tool_calls as tc, j}
                {@const tr = round.tool_results[j]}
                <div class="round-tool-item">
                  <div class="round-tool-header">
                    <span class="round-tool-name">{tc.function.name}</span>
                    {#if toolCallArg(tc)}
                      <span class="round-tool-arg">{toolCallArg(tc)}</span>
                    {/if}
                  </div>
                  {#if tr}
                    <div class="round-tool-result" class:success={tr.success} class:error={!tr.success}>
                      → {describeToolResult(tr)}
                    </div>
                    {#if tr.success && tr.name === 'batch_update_tags'}
                      {@const updated = tr.result['updated'] as string[] ?? []}
                      {@const skipped = tr.result['skipped'] as string[] ?? []}
                      {@const failed = tr.result['failed'] as {path:string,error:string}[] ?? []}
                      {#if updated.length > 0 || skipped.length > 0 || failed.length > 0}
                        <div class="round-tool-subdetails">
                          {#if updated.length > 0}
                            <div class="subdetail-section">
                              <span class="subdetail-label">Updated ({updated.length})</span>
                              <ul class="subdetail-list">
                                {#each updated as p}<li>{p}</li>{/each}
                              </ul>
                            </div>
                          {/if}
                          {#if skipped.length > 0}
                            <div class="subdetail-section">
                              <span class="subdetail-label">Skipped ({skipped.length})</span>
                              <ul class="subdetail-list">
                                {#each skipped as p}<li>{p}</li>{/each}
                              </ul>
                            </div>
                          {/if}
                          {#if failed.length > 0}
                            <div class="subdetail-section">
                              <span class="subdetail-label subdetail-label--error">Failed ({failed.length})</span>
                              <ul class="subdetail-list">
                                {#each failed as f}<li>{f.path}: {f.error}</li>{/each}
                              </ul>
                            </div>
                          {/if}
                        </div>
                      {/if}
                    {:else if tr.success && tr.name === 'list_folder_notes'}
                      {@const notes = tr.result['notes'] as {path:string,tags:string[]}[] ?? []}
                      {#if notes.length > 0}
                        <div class="round-tool-subdetails">
                          <ul class="subdetail-list">
                            {#each notes as note}
                              <li>
                                {note.path}
                                {#if note.tags && note.tags.length > 0}
                                  <span class="note-tags">[{note.tags.join(', ')}]</span>
                                {/if}
                              </li>
                            {/each}
                          </ul>
                        </div>
                      {/if}
                    {/if}
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {:else if message.tool_calls && message.tool_calls.length > 0}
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
    border-radius: var(--border-radius-lg);
    max-width: 85%;
    font-size: 13px;
    line-height: 1.5;
    word-wrap: break-word;
  }

  .ai-message.user {
    background: var(--color-chat-user-bg);
    color: var(--color-text-primary);
    align-self: flex-end;
    margin-left: auto;
    border-bottom-right-radius: 2px;
  }

  .ai-message.assistant {
    background: var(--color-chat-assistant-bg);
    color: var(--color-text-primary);
    align-self: flex-start;
    border-bottom-left-radius: 2px;
  }

  .ai-message.system {
    background: transparent;
    color: var(--color-text-tertiary);
    text-align: center;
    font-style: italic;
    align-self: center;
    max-width: 95%;
    padding: 4px 0;
  }

  .ai-message.tool {
    background: var(--color-chat-tool-call-bg);
    border: 1px solid var(--color-chat-tool-call-border);
    color: var(--color-text-primary);
    align-self: flex-start;
  }

  .message-role {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--color-text-tertiary);
    margin-bottom: 2px;
  }

  .message-content {
    white-space: pre-wrap;
  }

  .message-keep {
    margin-top: 6px;
    padding: 4px 0;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    font-size: 15px;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  .message-thinking {
    margin: 4px 0;
    border-radius: var(--border-radius-md, 6px);
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    overflow: hidden;
  }

  .thinking-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 4px 8px;
    background: none;
    border: none;
    cursor: pointer;
    font-size: 11px;
    font-family: inherit;
    color: var(--color-text-secondary);
    text-align: left;
  }

  .thinking-toggle:hover {
    background: var(--color-surface-hover);
  }

  .thinking-chevron {
    font-size: 10px;
    color: var(--color-text-tertiary);
  }

  .thinking-label {
    font-weight: 500;
    font-style: italic;
  }

  .thinking-content {
    padding: 6px 10px 8px 22px;
    font-size: 11px;
    color: var(--color-text-secondary);
    font-style: italic;
    white-space: pre-wrap;
    line-height: 1.4;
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
    border-radius: var(--border-radius-sm);
    background: var(--color-chat-context-badge-bg);
    color: var(--color-primary);
    font-size: 11px;
    font-weight: 500;
  }

  /* ---- Rounds (multi-step tool usage) ---------------------------------- */

  .message-rounds {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--color-border-primary);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .tool-round {
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    overflow: hidden;
  }

  .round-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 5px 8px;
    background: none;
    border: none;
    cursor: pointer;
    font-size: 12px;
    font-family: inherit;
    color: var(--color-text-secondary);
    text-align: left;
  }

  .round-toggle:hover {
    background: var(--color-surface-hover);
  }

  .round-chevron {
    font-size: 11px;
    color: var(--color-text-tertiary);
  }

  .round-label {
    font-weight: 500;
    color: var(--color-warning);
  }

  .round-details {
    padding: 4px 8px 8px 20px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .round-tool-item {
    font-size: 12px;
  }

  .round-tool-header {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }

  .round-tool-name {
    font-weight: 600;
    color: var(--color-warning);
    font-family: var(--font-mono, monospace);
    font-size: 11px;
  }

  .round-tool-arg {
    color: var(--color-text-tertiary);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
  }

  .round-tool-result {
    margin-top: 2px;
    font-size: 11px;
    color: var(--color-text-secondary);
    padding-left: 4px;
  }

  .round-tool-result.success {
    color: var(--color-success);
  }

  .round-tool-result.error {
    color: var(--color-danger);
  }

  .round-tool-subdetails {
    margin-top: 4px;
    padding-left: 8px;
    border-left: 2px solid var(--color-border-primary);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .subdetail-section {
    font-size: 11px;
  }

  .subdetail-label {
    font-weight: 600;
    color: var(--color-text-secondary);
  }

  .subdetail-label--error {
    color: var(--color-danger);
  }

  .subdetail-list {
    margin: 2px 0 0 12px;
    padding: 0;
    list-style: disc;
    color: var(--color-text-secondary);
    font-size: 11px;
  }

  .subdetail-list li {
    margin-bottom: 1px;
  }

  .note-tags {
    color: var(--color-primary);
    font-size: 10px;
    margin-left: 4px;
  }

  /* ---- Legacy flat tool calls (for loaded conversations without rounds) -- */

  .message-tool-calls {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--color-border-primary);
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
    color: var(--color-warning);
  }

  .tool-call-args {
    color: var(--color-text-secondary);
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    margin: 0;
    padding: 4px 6px;
    background: var(--color-surface-secondary);
    border-radius: var(--border-radius-sm);
    max-height: 120px;
    overflow-y: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>
