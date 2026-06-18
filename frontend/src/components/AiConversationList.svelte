<script lang="ts">
  import type { ConversationSummary } from '@app-types/index';
  import { formatRelativeTime } from '@utils/format';
  import Check from 'lucide-svelte/icons/check';
  import X from 'lucide-svelte/icons/x';
  import Pencil from 'lucide-svelte/icons/pencil';

  interface Props {
    conversations: ConversationSummary[];
    activeConversationId: string | null;
    onSelect: (id: string) => void;
    onDelete: (id: string) => void;
    onRename: (id: string, title: string) => void;
    onNewConversation: () => void;
  }

  let { conversations, activeConversationId, onSelect, onDelete, onRename, onNewConversation }: Props = $props();

  let renamingId = $state<string | null>(null);
  let renameValue = $state('');

  function startRename(e: MouseEvent, id: string, currentTitle: string): void {
    e.stopPropagation();
    renameValue = currentTitle || '';
    renamingId = id;
  }

  function commitRename(id: string): void {
    const trimmed = renameValue.trim();
    if (trimmed) {
      onRename(id, trimmed);
    }
    renamingId = null;
    renameValue = '';
  }

  function cancelRename(): void {
    renamingId = null;
    renameValue = '';
  }

  function handleRenameKeydown(e: KeyboardEvent, id: string): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRename(id);
    } else if (e.key === 'Escape') {
      cancelRename();
    }
  }
</script>

<div class="ai-conversation-list">
  <div class="conversation-list-header">
    <span class="conversation-list-title">Conversations</span>
    <button class="new-conversation-btn" onclick={onNewConversation} title="New conversation" aria-label="New conversation">
      +
    </button>
  </div>
  <div class="conversation-list-items">
    {#if conversations.length === 0}
      <div class="conversation-list-empty">No conversations yet</div>
    {:else}
      {#each conversations as conv (conv.id)}
        <div class="conversation-row" class:active={activeConversationId === conv.id}>
          {#if renamingId === conv.id}
            <form class="rename-form" onsubmit={() => { commitRename(conv.id); return false; }}>
              <input
                class="rename-input"
                type="text"
                bind:value={renameValue}
                onkeydown={(e) => handleRenameKeydown(e, conv.id)}
                aria-label="Rename conversation"
              />
              <button class="rename-confirm" type="submit" title="Save" aria-label="Save name">
                <Check size={13} strokeWidth={2} />
              </button>
              <button class="rename-cancel" type="button" onclick={cancelRename} title="Cancel" aria-label="Cancel rename">
                <X size={13} strokeWidth={2} />
              </button>
            </form>
          {:else}
            <button
              class="conversation-item"
              onclick={() => onSelect(conv.id)}
              title={conv.title ?? 'Untitled'}
            >
              <div class="conversation-title">{conv.title ?? 'Untitled'}</div>
              <div class="conversation-meta">
                <span class="conversation-model">{conv.model}</span>
                <span class="conversation-time">{formatRelativeTime(conv.updated_at)}</span>
              </div>
            </button>
            <div class="conversation-actions">
              <button
                class="conversation-action-btn"
                onclick={(e) => startRename(e, conv.id, conv.title ?? '')}
                title="Rename conversation"
                aria-label="Rename conversation"
              >
                <Pencil size={13} strokeWidth={1.75} />
              </button>
              <button
                class="conversation-action-btn delete-btn"
                onclick={(e) => { e.stopPropagation(); onDelete(conv.id); }}
                title="Delete conversation"
                aria-label="Delete conversation"
              >
                <X size={13} strokeWidth={2} />
              </button>
            </div>
          {/if}
        </div>
      {/each}
    {/if}
  </div>
</div>

<style>
  .ai-conversation-list {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .conversation-list-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .conversation-list-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-secondary);
  }

  .new-conversation-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: var(--color-primary);
    color: var(--color-text-inverse);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    transition: opacity 0.15s ease;
  }

  .new-conversation-btn:hover {
    opacity: 0.9;
  }

  .conversation-list-items {
    flex: 1;
    overflow-y: auto;
    padding: 4px 0;
  }

  .conversation-list-empty {
    padding: 12px;
    text-align: center;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }

  .conversation-row {
    position: relative;
    display: flex;
    align-items: center;
  }

  .conversation-row.active {
    background: var(--color-surface-active);
  }

  .conversation-row:hover .conversation-actions {
    opacity: 1;
  }

  .conversation-item {
    flex: 1;
    display: flex;
    flex-direction: column;
    text-align: left;
    padding: 6px 10px;
    border: none;
    background: none;
    cursor: pointer;
    color: var(--color-text-primary);
    transition: background 0.1s ease;
    border-radius: var(--border-radius-sm);
    min-width: 0;
  }

  .conversation-item:hover {
    background: var(--color-surface-hover);
  }

  .conversation-title {
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .conversation-meta {
    display: flex;
    gap: 6px;
    margin-top: 1px;
  }

  .conversation-model {
    font-size: 10px;
    color: var(--color-text-tertiary);
  }

  .conversation-time {
    font-size: 10px;
    color: var(--color-text-tertiary);
  }

  .conversation-actions {
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.15s ease;
    flex-shrink: 0;
    padding-right: 4px;
  }

  .conversation-action-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    font-size: 11px;
    line-height: 1;
    padding: 0;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .conversation-action-btn:hover {
    background: var(--color-surface-hover-strong);
  }

  .conversation-action-btn.delete-btn:hover {
    color: var(--color-danger-bright);
  }

  .rename-form {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px;
    width: 100%;
  }

  .rename-input {
    flex: 1;
    padding: 2px 4px;
    font-size: 12px;
    border: 1px solid var(--color-border-focus);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    min-width: 0;
  }

  .rename-confirm,
  .rename-cancel {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    cursor: pointer;
    font-size: 11px;
    line-height: 1;
    padding: 0;
  }

  .rename-confirm:hover {
    background: var(--color-surface-hover);
  }

  .rename-cancel:hover {
    background: var(--color-surface-hover);
  }
</style>