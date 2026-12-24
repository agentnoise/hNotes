<script lang="ts">
  /**
   * TalkPage — a conversation with the chat as a page of the book: questions
   * in bold, answers in blue, and a line to ask more at the foot. Without an
   * open conversation it asks a new question and lists the earlier ones. The
   * counterpart of AiChatPanel (Classic).
   */
  import { onMount, tick, untrack } from 'svelte';
  import AiMessage from '@components/AiMessage.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import PromptModal from '@components/PromptModal.svelte';
  import PageMenu, { type PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import { createNote } from '@api/client';
  import {
    addContextNote,
    cancelStreaming,
    clearError,
    deleteConversationById,
    getActiveConversationId,
    getContextNotes,
    getConversations,
    getError,
    getIsStreaming,
    getMessages,
    getStreamingContent,
    getStreamingThinking,
    getUseRag,
    loadConversations,
    removeContextNote,
    renameConversation,
    selectConversation,
    setUseRag,
  } from '@stores/aiChat.svelte';
  import { getPendingQuestion, getPendingQuote, takePendingQuestion, takePendingQuote } from '@stores/aiChatPanel.svelte';
  import { getAvailableModels, getIsConfigured, loadConfig } from '@stores/aiConfig.svelte';
  import { getUsableChatPrompts, type ChatPrompt } from '@stores/aiPrompts.svelte';
  import { getEditorSelectionText } from '@stores/editorSelection.svelte';
  import { getTree, pathExists, refreshTree } from '@stores/fileTree.svelte';
  import { closeLeaf, isOnePage, turnTo } from '@stores/notebook.svelte';
  import { isSemanticEnabled } from '@stores/search.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { getActiveTab, openTab, tabKind } from '@stores/tabs.svelte';
  import { ask, getDraft, getModel, getSeed, keepInOpenNote, newQuestion, setDraft, setModel } from '@stores/talk.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { answerHtml } from '@utils/answerHtml';
  import { formatShortDate } from '@utils/format';
  import { askAbout, readQuestion } from '@utils/marginNotes';
  import { folderOfTab, pageName } from '@utils/notebookPages';
  import { filterNoteNames, getAllNoteNames, stripKnownExtension } from '@utils/wikilinkResolver';

  const root = (): string | undefined => getActiveWorkspace()?.root_path;

  const messages = $derived(getMessages());
  const seed = $derived(getSeed());
  const conversation = $derived(getConversations().find((c) => c.id === getActiveConversationId()) ?? null);
  const started = $derived(getActiveConversationId() !== null || seed !== null);
  const firstQuestion = $derived(readQuestion(messages.find((m) => m.role === 'user')?.content ?? '').question);
  const title = $derived(conversation?.title || seed?.question || firstQuestion || (started ? 'Kept answer' : 'Ask something'));
  /** The note that the conversation started from. */
  const about = $derived(seed?.note ?? messages.find((m) => m.context_notes?.length)?.context_notes?.[0] ?? null);
  const openNote = $derived.by(() => {
    const active = getActiveTab();
    return active && tabKind(active) === 'note' ? active : null;
  });
  const answerAt = $derived(messages.findLastIndex((m) => m.role === 'assistant' && m.content.trim() !== ''));

  let list: HTMLElement | null = $state(null);
  let field: HTMLTextAreaElement | null = $state(null);
  let renaming = $state(false);
  let deleting = $state(false);

  const ready = Promise.all([loadConfig(), loadConversations(root())]);

  onMount(() => {
    void ready.then(() => list && (list.scrollTop = list.scrollHeight));
  });

  // A question typed in "Find, open or ask" starts a conversation.
  $effect(() => {
    if (getPendingQuestion() === null) return;
    untrack(() => {
      const question = takePendingQuestion();
      if (question) void askNew(question);
    });
  });
  async function askNew(question: string): Promise<void> {
    await ready;
    if (!getIsConfigured() || getIsStreaming()) {
      setDraft(question); // Can't be asked now: leave it on the line.
      return;
    }
    newQuestion();
    if (!(await ask(question))) setDraft(question);
  }

  // A passage to ask about, where there is no margin to ask in.
  $effect(() => {
    if (getPendingQuote() === null) return;
    untrack(() => {
      const passage = takePendingQuote();
      if (!passage) return;
      setDraft(`${askAbout(passage, '')}\n\n${getDraft()}`);
      void tick().then(() => {
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      });
    });
  });

  // The newest words stay in view.
  $effect(() => {
    void getStreamingContent();
    void messages.length;
    void tick().then(() => list && getActiveConversationId() && (list.scrollTop = list.scrollHeight));
  });

  async function submit(): Promise<void> {
    const question = getDraft().trim();
    if (!question || getIsStreaming()) return;
    setDraft('');
    mention = null;
    if (!(await ask(question))) setDraft(question);
  }

  // --- @ to add a note ---

  let mention = $state<string | null>(null);
  const mentioned = $derived(mention === null ? [] : filterNoteNames(getAllNoteNames(getTree()), mention).slice(0, 6));

  function onInput(): void {
    const typed = field?.value.slice(0, field.selectionStart) ?? '';
    mention = /(?:^|\s)@([^\s@]*)$/.exec(typed)?.[1] ?? null;
  }

  function addMentioned(path: string): void {
    addContextNote(path);
    const at = field?.selectionStart ?? 0;
    const text = getDraft();
    setDraft(text.slice(0, at).replace(/@[^\s@]*$/, '') + text.slice(at));
    mention = null;
    field?.focus();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (mention && mentioned.length) addMentioned(mentioned[0].path);
      else void submit();
    } else if (e.key === 'Escape' && mention !== null) {
      e.preventDefault();
      e.stopPropagation();
      mention = null;
    }
  }

  // --- What else there is to do ---

  function runPrompt(p: ChatPrompt): void {
    if (getIsStreaming()) return;
    const passage = getEditorSelectionText().trim();
    if (!passage && openNote) addContextNote(openNote);
    void ask(askAbout(passage, p.prompt));
  }

  const prompts = $derived<PageMenuItem[]>(getUsableChatPrompts().map((p) => ({ label: p.label, run: () => runPrompt(p) })));

  const more = $derived.by((): PageMenuItem[] => {
    const items: PageMenuItem[] = [];
    if (openNote && !getContextNotes().includes(openNote)) {
      const note = openNote;
      items.push({ label: `Let it read ${pageName(note)}`, run: () => addContextNote(note) });
    }
    if (isSemanticEnabled()) items.push({ label: 'Look in all my notes', on: getUseRag(), run: () => setUseRag(!getUseRag()) });
    if (conversation) {
      items.push({ label: 'Rename', run: () => (renaming = true), apart: items.length > 0 });
      items.push({ label: 'Delete', run: () => (deleting = true) });
    }
    const models = getAvailableModels();
    if (models.length) {
      items.push({ label: 'The usual model', on: getModel() === '', run: () => setModel(''), apart: items.length > 0 });
      for (const m of models) items.push({ label: m.name, on: getModel() === m.name, run: () => setModel(m.name) });
    }
    return items;
  });

  function keepLast(): void {
    const asked = messages.slice(0, answerAt).findLast((m) => m.role === 'user')?.content ?? '';
    keepInOpenNote(asked, messages[answerAt].content);
  }

  async function saveAsNote(): Promise<void> {
    const folder = about ? folderOfTab(about) : '';
    const name = title.replace(/[\\/:*?"<>|#[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80).trim() || 'Conversation';
    const at = (n: number): string => `${folder ? `${folder}/` : ''}${name}${n > 1 ? ` - ${n}` : ''}.md`;
    let n = 1;
    while (pathExists(at(n))) n++;
    const said = messages.flatMap((m, i) => {
      if (!m.content.trim()) return [];
      if (m.role === 'assistant') return [m.content.trim()];
      const { question } = readQuestion(m.content);
      return m.role !== 'user' || !question || (i === 0 && question === title) ? [] : [`## ${question}`];
    });
    const from = about ? [`From a conversation about [[${stripKnownExtension(about)}|${pageName(about)}]].`] : [];
    try {
      await createNote({ path: at(n), content: [...from, ...said].join('\n\n') + '\n' }, root());
      await refreshTree();
      showPage(at(n));
    } catch {
      showToast("The note couldn't be saved");
    }
  }

  function showPage(path: string): void {
    openTab(path);
    if (isOnePage()) {
      closeLeaf();
      turnTo('right');
    }
  }
</script>

<div class="talk">
  <div class="talk__head">
    {#if about}
      <span class="talk__about">About <button type="button" class="nb-link" title={about} onclick={() => showPage(about)}>{pageName(about)}</button></span>
    {:else}
      <span></span>
    {/if}
    <button type="button" class="nb-link" onclick={closeLeaf}>{isOnePage() ? 'Back' : 'Back to the folder'}</button>
  </div>

  <!-- Reached with Tab, so that the arrow keys can scroll it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="talk__page" role="region" aria-label="Questions and answers" tabindex="0" bind:this={list}>
    <h2 class="talk__title">{title}</h2>

    {#if !getIsConfigured()}
      {#await ready then}
        <p class="talk__note">No AI is set up yet. <button type="button" class="nb-link" onclick={() => requestOpenSettings('ai')}>Set one up in Settings</button></p>
      {/await}
    {/if}

    {#if seed}
      {#if seed.passage}<p class="talk__passage">{seed.passage}</p>{/if}
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- cleaned in answerHtml -->
      <div class="talk__answer">{@html answerHtml(seed.answer)}</div>
    {/if}

    {#each messages as message, i (i)}
      {#if message.role === 'user'}
        {@const said = readQuestion(message.content)}
        {#if said.passage}<p class="talk__passage">{said.passage}</p>{/if}
        {#if said.question && !(i === 0 && said.question === title)}<h3 class="talk__question">{said.question}</h3>{/if}
      {:else if message.role === 'assistant'}
        {#if message.thinking || message.rounds?.length || message.tool_calls?.length}<AiMessage {message} behind />{/if}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- cleaned in answerHtml -->
        <div class="talk__answer">{@html answerHtml(message.content)}</div>
      {/if}
    {/each}

    {#if getIsStreaming()}
      {#if getStreamingThinking()}<AiMessage message={{ role: 'assistant', content: '', thinking: getStreamingThinking() }} behind />{/if}
      <div class="talk__answer" aria-live="polite">
        {#if getStreamingContent()}
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- cleaned in answerHtml -->
          {@html answerHtml(getStreamingContent())}
        {:else}
          <p>Thinking…</p>
        {/if}
      </div>
    {/if}

    {#if getError()}
      <p class="talk__failed" role="alert">{getError()} <button type="button" class="nb-link" onclick={clearError}>All right</button></p>
    {/if}

    {#if !started && getConversations().length}
      <h3 class="talk__earlier">Earlier conversations</h3>
      <ul>
        {#each getConversations() as c (c.id)}
          <li>
            <button type="button" class="talk__line" onclick={() => selectConversation(c.id, root())}>
              <span class="talk__name">{c.title || 'Without a name'}</span>
              <span class="talk__dots" aria-hidden="true"></span>
              <span class="talk__date">{formatShortDate(c.updated_at)}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if getIsConfigured()}
    <form
      class="talk__foot"
      onsubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {#if mention !== null && mentioned.length}
        <ul class="talk__mention">
          {#each mentioned as n (n.path)}
            <li><button type="button" title={n.path} onclick={() => addMentioned(n.path)}>{n.name}</button></li>
          {/each}
        </ul>
      {/if}
      {#if getContextNotes().length}
        <p class="talk__reads">
          Reads
          {#each getContextNotes() as path (path)}
            <button type="button" title="Leave {path} out" aria-label="Leave {pageName(path)} out" onclick={() => removeContextNote(path)}>{pageName(path)} ×</button>
          {/each}
        </p>
      {/if}
      <label for="talk-more">{started ? 'Ask more' : 'Your question'}</label>
      <textarea
        id="talk-more"
        bind:this={field}
        rows="1"
        value={getDraft()}
        oninput={(e) => {
          setDraft(e.currentTarget.value);
          onInput();
        }}
        onkeydown={onKeydown}
      ></textarea>
      <div class="talk__do">
        {#if getIsStreaming()}
          <button type="button" class="nb-link talk__ask" onclick={cancelStreaming}>Stop</button>
        {:else}
          <button type="submit" class="nb-link talk__ask" disabled={!getDraft().trim()}>Ask</button>
        {/if}
        {#if answerAt !== -1}
          {#if openNote}<button type="button" class="nb-link" onclick={keepLast}>Keep the last answer in the margin</button>{/if}
          <button type="button" class="nb-link" disabled={getIsStreaming()} onclick={saveAsNote}>Save as a note</button>
        {/if}
        {#if started}<button type="button" class="nb-link" disabled={getIsStreaming()} onclick={newQuestion}>Other conversations</button>{/if}
        {#if prompts.length}<PageMenu label="Prompts" buttonClass="nb-link" items={prompts} disabled={getIsStreaming()}>Prompts</PageMenu>{/if}
        {#if more.length}<PageMenu label="More for this conversation" buttonClass="nb-link" items={more} disabled={getIsStreaming()}>More</PageMenu>{/if}
      </div>
    </form>
  {/if}
</div>

{#if conversation}
  <PromptModal
    isOpen={renaming}
    title="Rename the conversation"
    message="A new name for it:"
    defaultValue={conversation.title ?? ''}
    submitLabel="Rename"
    onSubmit={(name) => {
      renaming = false;
      if (name.trim()) void renameConversation(conversation.id, name.trim(), root());
    }}
    onCancel={() => (renaming = false)}
  />
  <ConfirmModal
    isOpen={deleting}
    title="Delete the conversation?"
    message="It can't be brought back. Answers you kept in your notes stay there."
    confirmLabel="Delete"
    onConfirm={() => {
      deleting = false;
      void deleteConversationById(conversation.id, root());
    }}
    onCancel={() => (deleting = false)}
  />
{/if}

<style>
  .talk {
    display: flex;
    flex-direction: column;
    height: 100%;
    font-size: 16px;
  }

  .talk__head {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 50px;
    padding: 6px 28px 0;
    box-sizing: border-box;
    color: var(--color-text-secondary);
  }

  .talk__about {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .talk__page {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 12px 28px 24px;
  }

  .talk__title {
    margin: 0 0 18px;
    font-family: var(--font-disp);
    font-size: 34px;
    font-weight: 800;
    line-height: 1.12;
    color: var(--color-text-heading);
    overflow-wrap: anywhere;
  }

  .talk__question {
    margin: 24px 0 8px;
    font-size: 19px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--color-text-heading);
    overflow-wrap: anywhere;
  }

  /* What was asked about, briefly. */
  .talk__passage {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    margin: 0 0 14px;
    padding-left: 12px;
    border-left: 2px solid var(--color-border-interactive);
    font-family: var(--font-read);
    font-size: 16.5px;
    line-height: 1.45;
    color: var(--color-text-secondary);
  }

  .talk__answer {
    margin-bottom: 14px;
    font-family: var(--font-read);
    font-size: 18.5px;
    line-height: 1.5;
    color: var(--nb-chat);
    overflow-wrap: anywhere;
  }
  .talk__answer :global(:is(p, ul, ol, blockquote, table, pre)) {
    margin: 0 0 10px;
  }
  .talk__answer :global(:is(ul, ol)) {
    padding-left: 22px;
  }
  .talk__answer :global(:is(h1, h2, h3, h4)) {
    margin: 14px 0 6px;
    font-family: var(--font-ui);
    font-size: 18px;
    line-height: 1.3;
    color: inherit;
  }
  .talk__answer :global(pre) {
    overflow: auto;
    padding: 10px 12px;
    border-radius: 6px;
    background: var(--color-surface-secondary);
    font-size: 15px;
  }
  .talk__answer :global(:is(a, strong)) {
    color: inherit;
  }
  .talk__answer :global(:is(td, th)) {
    padding: 4px 12px 4px 0;
    border-bottom: 1px solid var(--color-border-primary);
    text-align: left;
  }

  .talk__note,
  .talk__failed {
    margin: 0 0 14px;
    color: var(--color-text-secondary);
  }
  .talk__failed {
    color: var(--color-text-danger-soft);
  }

  .talk__earlier {
    margin: 12px 0 6px;
    font-size: 20px;
    font-weight: 800;
    color: var(--color-text-heading);
  }

  .talk ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .talk__answer :global(ul) {
    list-style: disc;
  }

  .talk__line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    min-height: 38px;
    padding: 6px 0;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    font-size: 17px;
    text-align: left;
    cursor: pointer;
  }
  .talk__line:hover .talk__name {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .talk__name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .talk__dots {
    flex: 1;
    min-width: 16px;
    border-bottom: 2px dotted var(--color-border-secondary);
  }
  .talk__date {
    flex: none;
    font-size: 15px;
    color: var(--color-text-secondary);
  }

  .talk__foot {
    position: relative;
    flex: none;
    padding: 10px 28px 16px;
  }
  .talk__foot label,
  .talk__reads {
    font-size: 15px;
    color: var(--color-text-secondary);
  }
  .talk__reads {
    margin: 0 0 6px;
  }
  .talk__reads button {
    padding: 2px 6px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 5px;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    cursor: pointer;
  }

  /* A line to write on. */
  .talk__foot textarea {
    box-sizing: border-box;
    display: block;
    width: 100%;
    min-height: 42px;
    max-height: 180px;
    padding: 8px 0;
    border: none;
    border-bottom: 1.5px dashed var(--nb-dash);
    border-radius: 0;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    font-size: 18px;
    line-height: 1.4;
    resize: none;
    field-sizing: content;
  }

  .talk__do {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 18px;
    margin-top: 10px;
  }
  .talk__do :global(.nb-link) {
    min-height: 30px;
    font-size: 15.5px;
  }
  .talk__do .talk__ask:not(:disabled) {
    color: var(--nb-chat);
  }
  .talk__do .talk__ask {
    font-weight: 700;
  }
  .talk__do :global(.nb-link.nb-link:disabled) {
    visibility: visible;
    color: var(--color-text-tertiary);
    text-decoration: none;
    cursor: default;
  }

  .talk__mention {
    position: absolute;
    left: 28px;
    right: 28px;
    bottom: 100%;
    z-index: 1;
    padding: 4px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    box-shadow: var(--shadow-dropdown);
  }
  .talk__mention button {
    width: 100%;
    min-height: 36px;
    padding: 4px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .talk__mention button:hover {
    background: var(--color-surface-hover);
  }

  @media (pointer: coarse) {
    .talk__line,
    .talk__mention button,
    .talk__do :global(.nb-link) {
      min-height: 44px;
    }
  }
</style>
