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
    getUseRag,
    setUseRag,
  } from '@stores/aiChat.svelte';
  import { isSemanticEnabled } from '@stores/search.svelte';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import {
    getConfig,
    getAvailableModels,
    getIsConfigured,
    loadConfig,
  } from '@stores/aiConfig.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getSelectedPath } from '@stores/selectedNote.svelte';
  import { getUsableChatPrompts, type ChatPrompt } from '@stores/aiPrompts.svelte';
  import { getEditorSelectionText } from '@stores/editorSelection.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { closeChatPanel, getPendingQuestion, getPendingQuote, takePendingQuestion, takePendingQuote } from '@stores/aiChatPanel.svelte';
  import { getActiveTab, tabKind } from '@stores/tabs.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import { closeLeaf, isOnePage, turnTo } from '@stores/notebook.svelte';
  import { getLastFocusedEditor } from '@stores/logToProject.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { keepAnswer } from '@utils/marginNotes';
  import AiMessage from './AiMessage.svelte';
  import AiConversationList from './AiConversationList.svelte';
  import { tick, untrack } from 'svelte';
  import Menu from 'lucide-svelte/icons/menu';
  import X from 'lucide-svelte/icons/x';
  import Plus from 'lucide-svelte/icons/plus';
  import Send from 'lucide-svelte/icons/send';
  import Paperclip from 'lucide-svelte/icons/paperclip';
  import FileText from 'lucide-svelte/icons/file-text';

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

  const ready = Promise.all([loadConfig(), loadConversations(getRoot())]);

  // A question asked from outside the panel ("Find, open or ask").
  $effect(() => {
    if (getPendingQuestion() === null) return;
    untrack(() => {
      const question = takePendingQuestion();
      if (question) void ask(question);
    });
  });

  // A passage picked in the note, to ask something about.
  let inputEl = $state<HTMLTextAreaElement | null>(null);
  $effect(() => {
    if (getPendingQuote() === null) return;
    untrack(() => {
      const passage = takePendingQuote();
      if (passage) void quote(passage);
    });
  });

  async function quote(passage: string): Promise<void> {
    await ready;
    if (getIsConfigured() && !getActiveConversationId()) await handleNewConversation();
    const quoted = passage
      .trim()
      .split('\n')
      .map((line) => `> ${line}`.trimEnd())
      .join('\n');
    messageInput = `${quoted}\n\n${messageInput}`;
    await tick();
    inputEl?.focus();
    inputEl?.setSelectionRange(messageInput.length, messageInput.length);
    if (inputEl) inputEl.scrollTop = inputEl.scrollHeight;
  }

  async function ask(question: string): Promise<void> {
    await ready;
    if (getIsConfigured() && !getIsStreaming()) {
      if (!getActiveConversationId()) await handleNewConversation();
      if (getActiveConversationId()) {
        await sendMessage(question, getRoot(), selectedModel || undefined);
        await loadConversations(getRoot());
        return;
      }
    }
    // Can't be sent now: leave it in the field.
    messageInput = question;
  }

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

  // §63 — run a custom prompt button: send the prompt with the editor selection
  // (if any) inline, else attach the current note as context. Starts a
  // conversation if none is active.
  const usablePrompts = $derived(getUsableChatPrompts());
  async function runPrompt(p: ChatPrompt): Promise<void> {
    if (isStreaming) return;
    if (!getActiveConversationId()) await handleNewConversation();
    if (!getActiveConversationId()) return;

    const selection = getEditorSelectionText().trim();
    let content: string;
    if (selection) {
      content = `${p.prompt}\n\n"""\n${selection}\n"""`;
    } else {
      const notePath = getSelectedPath();
      if (notePath) addContextNote(notePath);
      content = p.prompt;
    }
    await sendMessage(content, getRoot(), selectedModel || undefined);
    await loadConversations(getRoot());
  }

  // Answers can be kept beside a paragraph of the note that is open.
  const canKeep = $derived.by((): boolean => {
    const active = getActiveTab();
    return isNotebookLayout() && active !== null && tabKind(active) === 'note';
  });

  function keep(index: number): void {
    const open = getLastFocusedEditor();
    if (!open || open.path !== getActiveTab()) {
      showToast('Open the note to keep this in, then try again.');
      return;
    }
    const asked = messages.slice(0, index).findLast((m) => m.role === 'user')?.content ?? '';
    const { beside, pos } = keepAnswer(open.editor, asked, messages[index].content);
    if (isOnePage()) {
      closeLeaf();
      turnTo('right');
    }
    void tick().then(() => {
      const dom = open.editor.isDestroyed ? null : open.editor.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'nearest' });
    });
    const words = beside.length > 40 ? `${beside.slice(0, 40).trimEnd()}…` : beside;
    showToast(words ? `Kept beside “${words}”` : 'Kept in the note');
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
      <span class="chat-seal" aria-hidden="true">h</span>
      <div class="chat-header-text">
        <span class="chat-header-kicker">In-note Chat</span>
        <span class="chat-header-title">Assistant</span>
      </div>
      {#if showConversationList}
        <button class="toggle-conversations-btn active" onclick={() => showConversationList = false} title="Hide conversations" aria-label="Hide conversations">
          <Menu size={15} strokeWidth={1.75} />
        </button>
      {:else}
        <button class="toggle-conversations-btn" onclick={() => showConversationList = true} title="Show conversations" aria-label="Show conversations">
          <Menu size={15} strokeWidth={1.75} />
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
        <Plus size={15} strokeWidth={2} />
      </button>
      <button class="close-chat-btn" onclick={closeChatPanel} title="Close chat panel" aria-label="Close chat panel">
        <X size={15} strokeWidth={2} />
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
            <button class="error-dismiss" onclick={clearError} aria-label="Dismiss error">
              <X size={13} strokeWidth={2} />
            </button>
          </div>
        {/if}

        <div class="message-list" bind:this={messageListEl}>
          {#if !activeConversationId}
            <div class="chat-empty-state">
              <p>Start a new conversation</p>
              <button class="btn-primary" onclick={handleNewConversation}>New Chat</button>
            </div>
          {:else}
            {#each messages as msg, i}
              <AiMessage message={msg} onKeep={canKeep && msg.role === 'assistant' && msg.content.trim() ? () => keep(i) : undefined} />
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
            {#if usablePrompts.length > 0}
              <div class="prompt-buttons">
                {#each usablePrompts as p (p.id)}
                  <button
                    class="prompt-btn"
                    onclick={() => runPrompt(p)}
                    disabled={isStreaming}
                    title={p.prompt}
                  >{p.label}</button>
                {/each}
              </div>
            {/if}
            {#if contextNotes.length > 0}
              <div class="context-badges">
                {#each contextNotes as notePath}
                  <span class="context-badge">
                    @{notePath}
                    <button class="badge-remove" onclick={() => removeContextNote(notePath)} aria-label="Remove context note">
                      <X size={11} strokeWidth={2} />
                    </button>
                  </span>
                {/each}}
              </div>
            {/if}
            <div class="input-row">
              <textarea
                bind:this={inputEl}
                class="chat-input"
                bind:value={messageInput}
                oninput={handleInputChange}
                onkeydown={handleKeydown}
                placeholder="Type a message... (@ to add context)"
                rows="3"
                disabled={isStreaming}
              ></textarea>
              {#if isStreaming}
                <button class="send-btn cancel-btn" onclick={handleCancelStreaming} title="Cancel" aria-label="Cancel streaming">
                  <X size={15} strokeWidth={2} />
                </button>
              {:else}
                <button class="send-btn" onclick={handleSend} disabled={!messageInput.trim() || !activeConversationId} title="Send" aria-label="Send message">
                  <Send size={15} strokeWidth={1.75} />
                </button>
              {/if}
            </div>
            <div class="input-actions">
              <button class="context-btn" onclick={handleAddCurrentNote} title="Add current note as context" aria-label="Add current note as context">
                <Paperclip size={13} strokeWidth={1.75} /> Add current note
              </button>
              {#if isSemanticEnabled()}
                <button
                  class="context-btn"
                  class:active={getUseRag()}
                  onclick={() => setUseRag(!getUseRag())}
                  aria-pressed={getUseRag()}
                  title="Pull relevant passages from your notes into the conversation (semantic retrieval)"
                >
                  <Sparkles size={13} strokeWidth={1.75} /> Use notes {getUseRag() ? 'on' : 'off'}
                </button>
              {/if}
            </div>
            {#if showAtMention && filteredNotes.length > 0}
              <div class="at-mention-dropdown">
                {#each filteredNotes as note}
                  <button class="at-mention-item" onclick={() => handleNoteSelect(note.path)}>
                    <FileText size={13} strokeWidth={1.75} /> {note.name}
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
  /* Almanac §13 `.chat` — docked right panel, 360px, 1px strong left border. */
  .ai-chat-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    font-family: var(--font-read);
    font-size: 14.5px;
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
    color: var(--color-text-secondary);
    font-size: 14px;
  }

  .btn-secondary {
    padding: 6px 14px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .btn-secondary:hover {
    background: var(--color-surface-hover);
  }

  /* Almanac §13 `.chead` — red h seal + kicker/title + close. */
  .chat-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 15px 18px;
    border-bottom: 2px solid var(--color-border-strong);
    flex-shrink: 0;
  }

  .chat-seal {
    width: 24px;
    height: 24px;
    background: var(--color-interactive);
    color: var(--color-surface-primary);
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-disp);
    font-style: italic;
    font-weight: 600;
    font-size: 15px;
    flex-shrink: 0;
  }

  .chat-header-text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .chat-header-kicker {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 10px;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
    line-height: 1;
  }

  .chat-header-title {
    font-family: var(--font-disp);
    font-size: 16px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .toggle-conversations-btn {
    background: none;
    border: 1px solid transparent;
    border-radius: 0;
    cursor: pointer;
    padding: 2px 6px;
    font-size: 14px;
    color: var(--color-text-tertiary);
    transition: all 0.15s ease;
  }

  .toggle-conversations-btn:hover {
    background: var(--color-surface-hover);
  }

  .toggle-conversations-btn.active {
    color: var(--color-interactive);
  }

  .model-selector {
    padding: 4px 8px;
    font-family: var(--font-mono);
    font-size: 11px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    min-width: 0;
    max-width: 100px;
  }

  .new-chat-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: transparent;
    color: var(--color-text-tertiary);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    flex-shrink: 0;
  }

  .new-chat-btn:hover {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .close-chat-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: transparent;
    color: var(--color-text-tertiary);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    flex-shrink: 0;
    transition: all 0.15s ease;
  }

  .close-chat-btn:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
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
    border-right: 1px solid var(--color-border-primary);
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
    background: var(--color-surface-danger);
    border-bottom: 1px solid var(--color-border-danger);
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 11px;
    flex-shrink: 0;
  }

  .error-dismiss {
    background: none;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    padding: 0 4px;
    font-size: 14px;
  }

  .error-dismiss:hover {
    color: var(--color-text-primary);
  }

  /* Almanac §13 `.thread` — 18px padding, 18px gap. */
  .message-list {
    flex: 1;
    overflow-y: auto;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .chat-empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: 8px;
    color: var(--color-text-tertiary);
    text-align: center;
  }

  .chat-empty-state p {
    font-family: var(--font-read);
    font-size: 14px;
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
    background: var(--color-text-tertiary);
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

  /* Almanac §13 `.cinput` — 2px strong top rule, serif field. */
  .chat-input-area {
    border-top: 2px solid var(--color-border-strong);
    padding: 12px 18px;
    flex-shrink: 0;
    position: relative;
  }

  /* §63 — custom AI prompt buttons */
  .prompt-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-bottom: 8px;
  }
  .prompt-btn {
    padding: 3px 9px;
    border: 1px solid var(--color-border-primary);
    border-radius: 999px;
    background: var(--color-surface-secondary);
    color: var(--color-text-secondary);
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .prompt-btn:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
    border-color: var(--color-border-strong);
  }
  .prompt-btn:disabled { opacity: 0.5; cursor: not-allowed; }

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
    padding: 2px 8px;
    border-radius: 0;
    border: 1px solid var(--color-border-primary);
    background: transparent;
    color: var(--color-text-secondary);
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }

  .badge-remove {
    background: none;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    padding: 0;
    font-size: 10px;
    line-height: 1;
  }

  .badge-remove:hover {
    color: var(--color-danger);
  }

  .input-row {
    display: flex;
    gap: 10px;
    align-items: flex-end;
  }

  .chat-input {
    flex: 1;
    padding: 6px 10px;
    font-family: var(--font-read);
    font-size: 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-chat-input-bg);
    color: var(--color-text-primary);
    /* Vertical drag handle so the user can size the composer to taste. */
    resize: vertical;
    line-height: 1.55;
    min-height: 64px;
    max-height: 320px;
  }

  .chat-input:focus {
    outline: none;
    border-color: var(--color-border-focus);
  }

  .chat-input:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  /* Almanac §13 `.send` — red bg, paper text, ui small-caps. */
  .send-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border: none;
    border-radius: 0;
    background: var(--color-interactive);
    color: var(--color-surface-primary);
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
    flex-shrink: 0;
  }

  .send-btn:hover:not(:disabled) {
    background: var(--color-interactive-hover);
  }

  .send-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .send-btn.cancel-btn {
    background: var(--color-danger);
  }

  .input-actions {
    display: flex;
    gap: 4px;
    margin-top: 4px;
  }

  .context-btn {
    background: none;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 2px 4px;
    transition: color 0.15s ease;
  }

  .context-btn:hover {
    color: var(--color-interactive);
  }

  .context-btn.active {
    color: var(--color-interactive);
  }

  .at-mention-dropdown {
    position: absolute;
    bottom: 100%;
    left: 18px;
    right: 18px;
    max-height: 200px;
    overflow-y: auto;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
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
    font-family: var(--font-read);
    font-size: 13px;
    color: var(--color-text-primary);
    transition: background 0.1s ease;
  }

  .at-mention-item:hover {
    background: var(--color-surface-hover);
  }

  .btn-primary {
    padding: 8px 16px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    border: none;
    border-radius: 0;
    background: var(--color-interactive);
    color: var(--color-surface-primary);
    cursor: pointer;
  }

  .btn-primary:hover {
    background: var(--color-interactive-hover);
  }
</style>