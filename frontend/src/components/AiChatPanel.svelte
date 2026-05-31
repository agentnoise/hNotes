<script lang="ts">
  import {
    getConversations,
    getActiveConversationId,
    getMessages,
    getIsStreaming,
    getStreamingContent,
    getStreamingThinking,
    getContextNotes,
    getError,
    loadConversations,
    createNewConversation,
    selectConversation,
    deleteConversationById,
    renameConversation,
    sendMessage,
    cancelStreaming,
    addContextNote,
    removeContextNote,
    clearError,
  } from '@stores/aiChat.svelte';
  import {
    getConfig,
    getAvailableModels,
    getIsConfigured,
    loadConfig,
  } from '@stores/aiConfig.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getSelectedPath } from '@stores/selectedNote.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { closeChatPanel } from '@stores/aiChatPanel.svelte';
  import AiMessage from './AiMessage.svelte';
  import AiConversationList from './AiConversationList.svelte';
  import { onMount } from 'svelte';

  let messageInput = $state('');
  let showConversationList = $state(true);
  let messageListEl: HTMLElement | undefined = $state();
  let atMentionQuery = $state('');
  let showAtMention = $state(false);

  const conversations = $derived(getConversations());
  const activeConversationId = $derived(getActiveConversationId());
  const messages = $derived(getMessages());
  const isStreaming = $derived(getIsStreaming());
  const streamingContent = $derived(getStreamingContent());
  const streamingThinking = $derived(getStreamingThinking());
  const contextNotes = $derived(getContextNotes());
  const chatError = $derived(getError());
  const config = $derived(getConfig());
  const availableModels = $derived(getAvailableModels());
  const isConfigured = $derived(getIsConfigured());
  const tree = $derived(getTree());

  let selectedModel = $state('');

  $effect(() => {
    if (config?.model && !selectedModel) {
      selectedModel = config.model;
    }
  });

  function getRoot(): string | undefined {
    return getActiveWorkspace()?.root_path;
  }

  function flattenNodes(nodes: import('@app-types/index').FileNode[]): import('@app-types/index').FileNode[] {
    const result: import('@app-types/index').FileNode[] = [];
    for (const node of nodes) {
      if (!node.is_dir) {
        result.push(node);
      }
      if (node.children) {
        result.push(...flattenNodes(node.children));
      }
    }
    return result;
  }

  const noteFiles = $derived(flattenNodes(tree));

  const filteredNotes = $derived(
    atMentionQuery
      ? noteFiles.filter((n) =>
          n.name.toLowerCase().includes(atMentionQuery.toLowerCase()),
        ).slice(0, 8)
      : noteFiles.slice(0, 8),
  );

  onMount(() => {
    loadConfig();
    loadConversations(getRoot());
  });

  $effect(() => {
    if (activeConversationId) {
      setTimeout(() => scrollToBottom(), 50);
    }
  });

  $effect(() => {
    if (streamingContent) {
      setTimeout(() => scrollToBottom(), 50);
    }
  });

  function scrollToBottom(): void {
    if (messageListEl) {
      messageListEl.scrollTop = messageListEl.scrollHeight;
    }
  }

  async function handleNewConversation(): Promise<void> {
    const model = selectedModel || config?.model || 'llama3.2';
    await createNewConversation(model, getRoot());
  }

  async function handleSelectConversation(id: string): Promise<void> {
    await selectConversation(id, getRoot());
  }

  async function handleDeleteConversation(id: string): Promise<void> {
    await deleteConversationById(id, getRoot());
  }

  async function handleRenameConversation(id: string, title: string): Promise<void> {
    await renameConversation(id, title, getRoot());
  }

  async function handleSend(): Promise<void> {
    const content = messageInput.trim();
    if (!content || !activeConversationId || isStreaming) return;
    messageInput = '';
    atMentionQuery = '';
    showAtMention = false;
    await sendMessage(content, getRoot(), selectedModel || undefined);
    await loadConversations(getRoot());
  }

  function handleCancelStreaming(): void {
    cancelStreaming();
  }

  function handleInputChange(e: Event): void {
    const textarea = e.target as HTMLTextAreaElement;
    messageInput = textarea.value;
    const cursorPos = textarea.selectionStart;
    const textBeforeCursor = messageInput.slice(0, cursorPos);
    const atMatch = textBeforeCursor.lastIndexOf('@');
    if (atMatch !== -1 && (atMatch === 0 || textBeforeCursor[atMatch - 1] === ' ' || textBeforeCursor[atMatch - 1] === '\n')) {
      atMentionQuery = textBeforeCursor.slice(atMatch + 1);
      const hasSpace = atMentionQuery.includes(' ');
      if (hasSpace) {
        showAtMention = false;
      } else {
        showAtMention = true;
      }
    } else {
      showAtMention = false;
    }
  }

  function handleNoteSelect(notePath: string): void {
    addContextNote(notePath);
    showAtMention = false;
    atMentionQuery = '';
  }

  function handleAddCurrentNote(): void {
    const path = getSelectedPath();
    if (path) {
      addContextNote(path);
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleOpenSettings(): void {
    requestOpenSettings('ai');
  }
</script>

<div class="ai-chat-panel">
  {#if !isConfigured}
    <div class="chat-not-configured">
      <p class="not-configured-text">AI is not configured.</p>
      <button class="btn-secondary" onclick={handleOpenSettings}>Open Settings → AI</button>
    </div>
  {:else}
    <div class="chat-header">
      {#if showConversationList}
        <button class="toggle-conversations-btn active" onclick={() => showConversationList = false} title="Hide conversations" aria-label="Hide conversations">
          ☰
        </button>
      {:else}
        <button class="toggle-conversations-btn" onclick={() => showConversationList = true} title="Show conversations" aria-label="Show conversations">
          ☰
        </button>
      {/if}
      {#if availableModels.length > 0}
        <select class="model-selector" bind:value={selectedModel} title="Select model">
          <option value="">Default</option>
          {#each availableModels as m}
            <option value={m.name}>{m.name}</option>
          {/each}
        </select>
      {/if}
      <button class="new-chat-btn" onclick={handleNewConversation} title="New conversation" aria-label="New conversation">
        +
      </button>
      <button class="close-chat-btn" onclick={closeChatPanel} title="Close chat panel" aria-label="Close chat panel">
        ✕
      </button>
    </div>

    <div class="chat-body">
      {#if showConversationList}
        <div class="conversation-sidebar">
          <AiConversationList
            {conversations}
            {activeConversationId}
            onSelect={handleSelectConversation}
            onDelete={handleDeleteConversation}
            onRename={handleRenameConversation}
            onNewConversation={handleNewConversation}
          />
        </div>
      {/if}

      <div class="chat-main">
        {#if chatError}
          <div class="chat-error" role="alert">
            {chatError}
            <button class="error-dismiss" onclick={clearError} aria-label="Dismiss error">✕</button>
          </div>
        {/if}

        <div class="message-list" bind:this={messageListEl}>
          {#if !activeConversationId}
            <div class="chat-empty-state">
              <p>Start a new conversation</p>
              <button class="btn-primary" onclick={handleNewConversation}>New Chat</button>
            </div>
          {:else}
            {#each messages as msg}
              <AiMessage message={msg} />
            {/each}
            {#if isStreaming && (streamingContent || streamingThinking)}
              <AiMessage
                message={{
                  role: 'assistant',
                  content: streamingContent,
                  thinking: streamingThinking || undefined,
                }}
              />
            {:else if isStreaming}
              <div class="streaming-indicator">
                <span class="dot"></span>
                <span class="dot"></span>
                <span class="dot"></span>
              </div>
            {/if}
          {/if}
        </div>

        {#if activeConversationId}
          <div class="chat-input-area">
            {#if contextNotes.length > 0}
              <div class="context-badges">
                {#each contextNotes as notePath}
                  <span class="context-badge">
                    @{notePath}
                    <button class="badge-remove" onclick={() => removeContextNote(notePath)} aria-label="Remove context note">✕</button>
                  </span>
                {/each}}
              </div>
            {/if}
            <div class="input-row">
              <textarea
                class="chat-input"
                bind:value={messageInput}
                oninput={handleInputChange}
                onkeydown={handleKeydown}
                placeholder="Type a message... (@ to add context)"
                rows="1"
                disabled={isStreaming}
              ></textarea>
              {#if isStreaming}
                <button class="send-btn cancel-btn" onclick={handleCancelStreaming} title="Cancel" aria-label="Cancel streaming">
                  ✕
                </button>
              {:else}
                <button class="send-btn" onclick={handleSend} disabled={!messageInput.trim() || !activeConversationId} title="Send" aria-label="Send message">
                  ➤
                </button>
              {/if}
            </div>
            <div class="input-actions">
              <button class="context-btn" onclick={handleAddCurrentNote} title="Add current note as context" aria-label="Add current note as context">
                📎 Add current note
              </button>
            </div>
            {#if showAtMention && filteredNotes.length > 0}
              <div class="at-mention-dropdown">
                {#each filteredNotes as note}
                  <button class="at-mention-item" onclick={() => handleNoteSelect(note.path)}>
                    📄 {note.name}
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .ai-chat-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    font-size: 13px;
  }

  .chat-not-configured {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 24px;
    text-align: center;
    gap: 12px;
  }

  .not-configured-text {
    color: var(--color-text-secondary, #6b7280);
    font-size: 13px;
  }

  .btn-secondary {
    padding: 6px 14px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .btn-secondary:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .chat-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    flex-shrink: 0;
  }

  .toggle-conversations-btn {
    background: none;
    border: 1px solid transparent;
    border-radius: var(--border-radius-sm);
    cursor: pointer;
    padding: 2px 6px;
    font-size: 14px;
    color: var(--color-text-secondary, #6b7280);
    transition: all 0.15s ease;
  }

  .toggle-conversations-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .toggle-conversations-btn.active {
    color: var(--color-primary, #6366f1);
  }

  .model-selector {
    flex: 1;
    padding: 4px 8px;
    font-size: 12px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    min-width: 0;
  }

  .new-chat-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: var(--color-primary, #6366f1);
    color: var(--color-text-inverse, #ffffff);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    transition: opacity 0.15s ease;
    flex-shrink: 0;
  }

  .new-chat-btn:hover {
    opacity: 0.9;
  }

  .close-chat-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    flex-shrink: 0;
    transition: all 0.15s ease;
  }

  .close-chat-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
    color: var(--color-text-primary, #374151);
  }

  .chat-body {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .conversation-sidebar {
    width: 160px;
    flex-shrink: 0;
    border-right: 1px solid var(--color-border-primary, #e5e7eb);
    overflow-y: auto;
  }

  .chat-main {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .chat-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    background: var(--color-surface-danger, rgba(248, 113, 113, 0.1));
    border-bottom: 1px solid var(--color-border-danger, #fca5a5);
    color: var(--color-text-primary, #374151);
    font-size: 12px;
    flex-shrink: 0;
  }

  .error-dismiss {
    background: none;
    border: none;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    padding: 0 4px;
    font-size: 14px;
  }

  .error-dismiss:hover {
    color: var(--color-text-primary, #374151);
  }

  .message-list {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .chat-empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: 8px;
    color: var(--color-text-tertiary, #9ca3af);
    text-align: center;
  }

  .chat-empty-state p {
    font-size: 13px;
    margin: 0;
  }

  .streaming-indicator {
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 8px 12px;
  }

  .streaming-indicator .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-text-tertiary, #9ca3af);
    animation: streaming-dots 1.2s infinite;
  }

  .streaming-indicator .dot:nth-child(2) {
    animation-delay: 0.2s;
  }

  .streaming-indicator .dot:nth-child(3) {
    animation-delay: 0.4s;
  }

  @keyframes streaming-dots {
    0%, 80%, 100% { opacity: 0.3; }
    40% { opacity: 1; }
  }

  .chat-input-area {
    border-top: 1px solid var(--color-border-primary, #e5e7eb);
    padding: 8px;
    flex-shrink: 0;
    position: relative;
  }

  .context-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 4px;
  }

  .context-badge {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 6px;
    border-radius: var(--border-radius-sm);
    background: var(--color-chat-context-badge-bg, rgba(99, 102, 241, 0.1));
    color: var(--color-primary, #6366f1);
    font-size: 11px;
    font-weight: 500;
  }

  .badge-remove {
    background: none;
    border: none;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    padding: 0;
    font-size: 10px;
    line-height: 1;
  }

  .badge-remove:hover {
    color: var(--color-danger-bright, #ef4444);
  }

  .input-row {
    display: flex;
    gap: 6px;
    align-items: flex-end;
  }

  .chat-input {
    flex: 1;
    padding: 6px 10px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    background: var(--color-chat-input-bg, #ffffff);
    color: var(--color-text-primary, #374151);
    resize: none;
    font-family: inherit;
    line-height: 1.4;
    min-height: 32px;
    max-height: 120px;
  }

  .chat-input:focus {
    outline: none;
    border-color: var(--color-border-focus, #3b82f6);
    box-shadow: 0 0 0 2px var(--color-border-focus-light, rgba(59, 130, 246, 0.15));
  }

  .chat-input:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .send-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border: none;
    border-radius: var(--border-radius-md);
    background: var(--color-primary, #6366f1);
    color: var(--color-text-inverse, #ffffff);
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
    transition: opacity 0.15s ease;
    flex-shrink: 0;
  }

  .send-btn:hover:not(:disabled) {
    opacity: 0.9;
  }

  .send-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .send-btn.cancel-btn {
    background: var(--color-danger, #dc2626);
  }

  .input-actions {
    display: flex;
    gap: 4px;
    margin-top: 4px;
  }

  .context-btn {
    background: none;
    border: none;
    color: var(--color-text-tertiary, #9ca3af);
    cursor: pointer;
    font-size: 11px;
    padding: 2px 4px;
    transition: color 0.15s ease;
  }

  .context-btn:hover {
    color: var(--color-text-primary, #374151);
  }

  .at-mention-dropdown {
    position: absolute;
    bottom: 100%;
    left: 8px;
    right: 8px;
    max-height: 200px;
    overflow-y: auto;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    z-index: var(--z-index-sidebar);
  }

  .at-mention-item {
    display: block;
    width: 100%;
    padding: 6px 10px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 12px;
    color: var(--color-text-primary, #374151);
    transition: background 0.1s ease;
  }

  .at-mention-item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }
</style>