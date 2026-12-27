<script lang="ts">
  /**
   * NoteMasthead — the editorial doc-meta row (spec §5).
   *
   * Renders above the editor/viewer body:
   *   {title}                        ← derived from the file path
   *   Updated 5h ago · 1,240 words · 6 min read
   *   #tag  #tag  #tag  [+]
   *   ─────────────────────────────────────────
   *
   * Computes word count + reading time from the raw markdown (minus the
   * YAML frontmatter block). Title comes from the file name — renaming
   * still goes through the file-tree's existing rename flow.
   *
   * Tags: when `onAddTag` + `onRemoveTag` are provided, pills get a
   * hover-× to remove and a trailing [+] that expands to an inline input
   * (Enter to add, Esc/blur to cancel). When the props are omitted, pills
   * render read-only.
   */
  import { tick } from 'svelte';
  import Plus from 'lucide-svelte/icons/plus';
  import X from 'lucide-svelte/icons/x';
  import Settings2 from 'lucide-svelte/icons/settings-2';
  import Tag from 'lucide-svelte/icons/tag';
  import Pin from 'lucide-svelte/icons/pin';
  import History from 'lucide-svelte/icons/history';
  import Bookmark from 'lucide-svelte/icons/bookmark';
  import { formatRelativeTime } from '@utils/format';
  import { extractTags, stripFrontmatter, parseFrontmatter } from '@utils/frontmatter';
  import { isMastheadFrozen, toggleMastheadFrozen } from '@stores/editorPrefs.svelte';
  import { isFocusMode } from '@stores/focusMode.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';

  interface Props {
    /** Display name for the note (file name minus extension). */
    title: string;
    /** Red ui small-caps kicker above the title — typically the parent
     *  folder path for context. Omit to render no kicker. */
    kicker?: string;
    /** Epoch millis of the most recent save, or null when not known. */
    updated?: number | null;
    /** Raw note content including any frontmatter — used to derive word
     *  count, reading time, and tag chips. */
    content: string;
    /** Add a new tag. When provided alongside `onRemoveTag`, the
     *  masthead enables inline tag editing. */
    onAddTag?: (tag: string) => void;
    /** Remove a tag by value. */
    onRemoveTag?: (tag: string) => void;
    /** Set (create or update) a frontmatter attribute. When provided
     *  alongside `onRemoveAttribute`, the masthead shows an Attributes
     *  button that expands an inline key/value editor. */
    onSetAttribute?: (key: string, value: string) => void;
    /** Remove a frontmatter attribute by key. */
    onRemoveAttribute?: (key: string) => void;
    /** When true, show the freeze (pin) control and honour the global
     *  masthead-frozen preference by pinning the masthead. Editor-only;
     *  the read-only viewer omits it. */
    freezable?: boolean;
    /** Open the §62 version-history modal for this note. When provided, the
     *  masthead shows a history (clock) control alongside the freeze pin. */
    onShowHistory?: () => void;
    /** Whether this note is pinned to the Today page. */
    pinned?: boolean;
    /** Pin/unpin the note on the Today page. When provided, the masthead
     *  shows a bookmark control. */
    onTogglePin?: () => void;
  }

  let {
    title,
    kicker = '',
    updated = null,
    content,
    onAddTag,
    onRemoveTag,
    onSetAttribute,
    onRemoveAttribute,
    freezable = false,
    onShowHistory,
    pinned = false,
    onTogglePin,
  }: Props = $props();

  // Freeze (sticky masthead) — driven by the global editorPrefs store. The
  // pin button toggles it; the `frozen` class applies the sticky styling.
  // Suppressed in focus mode (phase 3) so distraction-free writing keeps the
  // masthead in normal flow; the saved preference is preserved for exit.
  const focused = $derived(isFocusMode());
  const frozen = $derived(freezable && isMastheadFrozen() && !focused);

  // Condense-on-scroll (freeze phase 2). A 1px sentinel sits at the natural
  // bottom of the masthead; once it scrolls above the top of the editor's
  // scroll container the masthead collapses its kicker + shrinks the title to
  // a compact bar (tags/attributes stay reachable). Only active while frozen.
  let sentinelEl = $state<HTMLElement | null>(null);
  let condensed = $state(false);

  function findScrollParent(el: HTMLElement): HTMLElement | null {
    let node: HTMLElement | null = el.parentElement;
    while (node) {
      const oy = getComputedStyle(node).overflowY;
      if (oy === 'auto' || oy === 'scroll') return node;
      node = node.parentElement;
    }
    return null;
  }

  $effect(() => {
    if (!frozen || !sentinelEl || typeof IntersectionObserver === 'undefined') {
      condensed = false;
      return;
    }
    const root = findScrollParent(sentinelEl);
    const io = new IntersectionObserver(
      ([entry]) => {
        // Condense only when the sentinel has left past the TOP of the root
        // (scrolled up out of view), not when it's still below the fold.
        const rootTop = entry.rootBounds?.top ?? 0;
        condensed = !entry.isIntersecting && entry.boundingClientRect.top < rootTop;
      },
      { root, threshold: 0 },
    );
    io.observe(sentinelEl);
    return () => io.disconnect();
  });

  // In the Notebook layout the folder, history and pins are at the top of the
  // page, and tags and attributes share one line that opens to edit them.
  const book = $derived(isNotebookLayout());
  let editingDetails = $state(false);

  // Words-per-minute floor for "min read". 200 wpm is the commonly cited
  // average for prose reading; we round and clamp to ≥ 1 so very short
  // notes still get a credible value rather than "0 min read".
  const WPM = 200;

  const body = $derived(stripFrontmatter(content).body);
  const wordCount = $derived(
    body.trim().length === 0
      ? 0
      : body.trim().split(/\s+/).filter((w) => w.length > 0).length,
  );
  const readingMin = $derived(
    wordCount === 0 ? 0 : Math.max(1, Math.round(wordCount / WPM)),
  );
  const tags = $derived(extractTags(content));
  const updatedText = $derived(
    typeof updated === 'number' ? formatRelativeTime(updated) : null,
  );
  const wordsLabel = $derived(
    wordCount === 1 ? '1 word' : `${wordCount.toLocaleString()} words`,
  );
  const canEditTags = $derived(typeof onAddTag === 'function' && typeof onRemoveTag === 'function');

  // Inline add-tag input state
  let addingTag = $state(false);
  let newTagValue = $state('');
  let inputEl = $state<HTMLInputElement | null>(null);

  // When condensed, tags collapse to a chip button (inline with Attributes);
  // this tracks whether the user has expanded the tag pills.
  let showTags = $state(false);

  async function toggleTags(): Promise<void> {
    showTags = !showTags;
    // Opening with no tags yet jumps straight into the add-tag input.
    if (showTags && tags.length === 0) await startAddTag();
  }

  async function startAddTag(): Promise<void> {
    if (!canEditTags) return;
    addingTag = true;
    newTagValue = '';
    await tick();
    inputEl?.focus();
  }

  function commitAddTag(): void {
    const trimmed = newTagValue.trim();
    if (trimmed && !tags.includes(trimmed) && onAddTag) {
      onAddTag(trimmed);
    }
    newTagValue = '';
    // Stay in add mode so the user can chain multiple — Esc / blur exits.
    inputEl?.focus();
  }

  function cancelAddTag(): void {
    addingTag = false;
    newTagValue = '';
  }

  function handleInputKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitAddTag();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelAddTag();
    }
  }

  function removeTag(tag: string): void {
    if (onRemoveTag) onRemoveTag(tag);
  }

  // ── Attributes (frontmatter key/value pairs) ───────────────────────────
  // Accessed via a button rather than shown constantly. `banner` and `tags`
  // are owned elsewhere (banner picker / tag pills) so they're excluded.
  const canEditAttributes = $derived(
    typeof onSetAttribute === 'function' && typeof onRemoveAttribute === 'function',
  );
  const attributes = $derived.by(() => {
    const fm = parseFrontmatter(content);
    if (!fm) return [] as { key: string; value: string }[];
    return Object.entries(fm)
      .filter(([key]) => key !== 'banner' && key !== 'tags')
      .map(([key, value]) => ({ key, value: value == null ? '' : String(value) }));
  });

  let showAttributes = $state(false);
  let newAttrKey = $state('');
  let newAttrValue = $state('');
  let newAttrKeyEl = $state<HTMLInputElement | null>(null);

  async function toggleAttributes(): Promise<void> {
    showAttributes = !showAttributes;
    if (showAttributes) {
      await tick();
      // Focus the new-key field only when there's nothing to edit yet.
      if (attributes.length === 0) newAttrKeyEl?.focus();
    }
  }

  /** Commit an edited value for an existing attribute. Clearing the value
   *  removes the key (mirrors the modal's "empty value = delete" rule). */
  function commitAttrValue(key: string, raw: string): void {
    const value = raw.trim();
    if (value) onSetAttribute?.(key, value);
    else onRemoveAttribute?.(key);
  }

  /** Commit the pending new attribute. Needs both a key and a value. */
  function commitNewAttr(): void {
    const key = newAttrKey.trim();
    const value = newAttrValue.trim();
    if (!key || !value) return;
    onSetAttribute?.(key, value);
    newAttrKey = '';
    newAttrValue = '';
    newAttrKeyEl?.focus();
  }

  function handleAttrValueKeydown(e: KeyboardEvent, key: string): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitAttrValue(key, (e.target as HTMLInputElement).value);
      (e.target as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      showAttributes = false;
    }
  }

  function handleNewAttrKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitNewAttr();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      showAttributes = false;
    }
  }
</script>

<header class="masthead" class:frozen class:condensed>
  {#if kicker && !book}
    <div class="kicker">{kicker}</div>
  {/if}
  <div class="headline">
  <h1 class="title">{title}</h1>

  {#if book}
    <!-- One line: when, how long, and the tags, which open to edit them. -->
    <div class="facts">
      {#if updatedText}<span title="Last changed">{updatedText.charAt(0).toUpperCase() + updatedText.slice(1)}</span>{/if}
      {#if wordCount > 0}<span>{wordsLabel}</span>{/if}
      {#if canEditTags || canEditAttributes || tags.length > 0}
        <button
          type="button"
          class="details"
          aria-expanded={editingDetails}
          title="Edit tags and attributes"
          onclick={() => (editingDetails = !editingDetails)}
        >
          {#each tags as tag (tag)}<span class="details__tag">{tag}</span>{/each}
          {#each attributes as attr (attr.key)}<span>{attr.key}: {attr.value}</span>{/each}
          {#if tags.length === 0 && attributes.length === 0}<span>Add tags</span>{/if}
        </button>
      {/if}
    </div>
  {:else}
  <div class="meta">
    {#if updatedText}
      <span>Updated {updatedText}</span>
    {/if}
    {#if wordCount > 0}
      {#if updatedText}
        <span class="dot" aria-hidden="true"></span>
      {/if}
      <span>{wordsLabel}</span>
      <span class="dot" aria-hidden="true"></span>
      <span>{readingMin} min read</span>
    {/if}
    {#if onTogglePin && !focused}
      <button
        type="button"
        class="freeze"
        class:active={pinned}
        aria-pressed={pinned}
        onclick={onTogglePin}
        title={pinned ? 'Unpin from Today' : 'Pin to Today'}
        aria-label={pinned ? 'Unpin from Today' : 'Pin to Today'}
      >
        <Bookmark size={13} strokeWidth={2} />
      </button>
    {/if}
    {#if onShowHistory && !focused}
      <button
        type="button"
        class="freeze"
        onclick={onShowHistory}
        title="Version history"
        aria-label="Version history"
      >
        <History size={13} strokeWidth={2} />
      </button>
    {/if}
    {#if freezable && !focused}
      <button
        type="button"
        class="freeze"
        class:active={frozen}
        aria-pressed={frozen}
        onclick={toggleMastheadFrozen}
        title={frozen ? 'Unfreeze masthead' : 'Freeze masthead'}
        aria-label={frozen ? 'Unfreeze masthead' : 'Freeze masthead'}
      >
        <Pin size={13} strokeWidth={2} />
      </button>
    {/if}
  </div>
  {/if}
  </div>

  {#snippet tagsBody()}
    {#each tags as tag (tag)}
      <span class="pill" class:editable={canEditTags}>
        <span class="pill-label">{tag}</span>
        {#if canEditTags}
          <button
            type="button"
            class="pill-remove"
            onclick={() => removeTag(tag)}
            title="Remove {tag}"
            aria-label="Remove tag {tag}"
          >
            <X size={11} strokeWidth={2.25} />
          </button>
        {/if}
      </span>
    {/each}

    {#if canEditTags}
      {#if addingTag}
        <input
          bind:this={inputEl}
          bind:value={newTagValue}
          class="tag-input"
          type="text"
          placeholder="tag"
          aria-label="New tag"
          onkeydown={handleInputKeydown}
          onblur={cancelAddTag}
        />
      {:else}
        <button
          type="button"
          class="add-tag"
          onclick={startAddTag}
          title="Add tag"
          aria-label="Add tag"
        >
          <Plus size={12} strokeWidth={2.25} />
        </button>
      {/if}
    {/if}
  {/snippet}

  {#snippet attrsBody()}
    {#each attributes as attr (attr.key)}
      <div class="attr-row">
        <span class="attr-key" title={attr.key}>{attr.key}</span>
        <input
          class="attr-value"
          type="text"
          value={attr.value}
          aria-label="{attr.key} value"
          onkeydown={(e) => handleAttrValueKeydown(e, attr.key)}
          onblur={(e) => commitAttrValue(attr.key, (e.target as HTMLInputElement).value)}
        />
        <button
          type="button"
          class="attr-remove"
          onclick={() => onRemoveAttribute?.(attr.key)}
          title="Remove {attr.key}"
          aria-label="Remove attribute {attr.key}"
        >
          <X size={12} strokeWidth={2.25} />
        </button>
      </div>
    {/each}

    <div class="attr-row attr-row--new">
      <input
        bind:this={newAttrKeyEl}
        bind:value={newAttrKey}
        class="attr-key-input"
        type="text"
        placeholder="key"
        aria-label="New attribute key"
        onkeydown={handleNewAttrKeydown}
      />
      <input
        bind:value={newAttrValue}
        class="attr-value"
        type="text"
        placeholder="value"
        aria-label="New attribute value"
        onkeydown={handleNewAttrKeydown}
      />
      <button
        type="button"
        class="attr-add"
        onclick={commitNewAttr}
        disabled={!newAttrKey.trim() || !newAttrValue.trim()}
        title="Add attribute"
        aria-label="Add attribute"
      >
        <Plus size={12} strokeWidth={2.25} />
      </button>
    </div>
  {/snippet}

  {#snippet attrsToggle()}
    <button
      type="button"
      class="chip-toggle"
      class:open={showAttributes}
      aria-expanded={showAttributes}
      onclick={toggleAttributes}
      title="Edit attributes"
    >
      <Settings2 size={12} strokeWidth={2} />
      <span>Attributes{#if attributes.length > 0} · {attributes.length}{/if}</span>
    </button>
  {/snippet}

  {#if book}
    {#if editingDetails}
      <div class="tags">{@render tagsBody()}</div>
      {#if canEditAttributes}<div class="attrs-panel">{@render attrsBody()}</div>{/if}
    {/if}
  {:else if condensed}
    <!-- Condensed: tags + attributes collapse to inline chip buttons that
         expand their editor on click. -->
    {#if tags.length > 0 || canEditTags || canEditAttributes}
      <div class="compact-controls">
        {#if tags.length > 0 || canEditTags}
          <button
            type="button"
            class="chip-toggle"
            class:open={showTags}
            aria-expanded={showTags}
            onclick={toggleTags}
            title="Edit tags"
          >
            <Tag size={12} strokeWidth={2} />
            <span>Tags{#if tags.length > 0} · {tags.length}{/if}</span>
          </button>
        {/if}
        {#if canEditAttributes}
          {@render attrsToggle()}
        {/if}
      </div>
      {#if showTags && (tags.length > 0 || canEditTags)}
        <div class="tags">{@render tagsBody()}</div>
      {/if}
      {#if showAttributes && canEditAttributes}
        <div class="attrs-panel">{@render attrsBody()}</div>
      {/if}
    {/if}
  {:else}
    <!-- Full: tag pills always visible; attributes behind its toggle. -->
    {#if tags.length > 0 || canEditTags}
      <div class="tags">{@render tagsBody()}</div>
    {/if}
    {#if canEditAttributes}
      <div class="attrs">
        {@render attrsToggle()}
        {#if showAttributes}
          <div class="attrs-panel">{@render attrsBody()}</div>
        {/if}
      </div>
    {/if}
  {/if}

  <hr class="rule" />
</header>

{#if freezable && !focused}
  <!-- Sentinel at the masthead's natural bottom; drives condense-on-scroll. -->
  <div class="mh-sentinel" bind:this={sentinelEl} aria-hidden="true"></div>
{/if}

<style>
  .masthead {
    margin: 0 0 22px;
  }

  .facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 14px;
    min-width: 0;
    color: var(--color-text-secondary);
    font-family: var(--font-ui);
    font-size: 15px;
    line-height: 1.4;
  }

  .details {
    display: flex;
    flex-wrap: wrap;
    gap: 0 14px;
    min-width: 0;
    margin: 0 -8px;
    padding: 3px 8px;
    border: none;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .details:hover {
    background: var(--color-surface-hover);
  }

  .details__tag {
    font-weight: 700;
    color: var(--color-text-primary);
  }

  /* Kicker — red ui small-caps above the title (spec §6). */
  .kicker {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 12px;
    letter-spacing: 0.26em;
    text-transform: uppercase;
    color: var(--color-interactive);
    margin: 0 0 13px;
    line-height: 1;
  }

  .title {
    font-family: var(--font-disp);
    font-weight: 600;
    font-size: 48px;
    line-height: 1.03;
    letter-spacing: -0.018em;
    color: var(--color-text-heading);
    margin: 0 0 16px;
    max-width: 18ch;
    transition: font-size 0.18s ease, margin 0.18s ease;
  }

  /* Phone width (matches compactLayout's COMPACT_MEDIA_QUERY). */
  @media (max-width: 768px) {
    .title {
      font-size: 34px;
      max-width: none;
      overflow-wrap: anywhere;
    }
  }

  /* Byline — mono 11/.04em, bottom strong rule (spec §6 `.byl`). */
  .meta {
    display: flex;
    align-items: center;
    gap: 9px;
    flex-wrap: wrap;
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.04em;
    color: var(--color-text-secondary);
    padding-bottom: 14px;
    border-bottom: 1px solid var(--color-border-strong);
  }

  .meta .dot {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: var(--color-text-tertiary);
    flex-shrink: 0;
  }

  /* Freeze (pin) toggle — sits at the right end of the byline row. */
  .freeze {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--color-text-tertiary);
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease;
  }

  .freeze:hover {
    color: var(--color-interactive);
  }

  .freeze.active {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  /* Frozen: pin the whole masthead to the top of the editor scroll area.
     Opaque background + bottom rule so the body scrolls cleanly underneath;
     margin is zeroed so no transparent gap lets body text bleed through. */
  .masthead.frozen {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--color-surface-primary);
    margin-bottom: 0;
    padding: 14px 0 16px;
    border-bottom: 1px solid var(--color-border-strong);
  }

  /* Headline wrapper — block in the full layout (title over byline, unchanged);
     becomes a single compact row when condensed. */

  /* 1px sentinel that drives condense-on-scroll; never visible. */
  .mh-sentinel {
    height: 1px;
    margin: 0;
    pointer-events: none;
  }

  /* Condensed (frozen + scrolled past): drop the kicker, shrink the title and
     sit it inline with the byline. Tags/attributes stay below so they remain
     editable while scrolled (the reason for freezing in the first place). */
  .masthead.condensed {
    padding-top: 10px;
    padding-bottom: 12px;
  }

  .masthead.condensed .kicker {
    display: none;
  }

  .masthead.condensed .headline {
    display: flex;
    flex-direction: row;
    align-items: baseline;
    flex-wrap: wrap;
    column-gap: 14px;
  }

  .masthead.condensed .title {
    font-size: 19px;
    line-height: 1.2;
    margin: 0;
    max-width: 32ch;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .masthead.condensed .meta {
    flex: 1;
    min-width: 0;
    padding-bottom: 0;
    border-bottom: none;
  }

  .masthead.condensed .tags {
    margin-top: 10px;
  }

  .tags {
    margin-top: 16px;
    display: flex;
    gap: 7px;
    flex-wrap: wrap;
    align-items: center;
  }

  /* Tag pills — ui small-caps, 1px hair border, no fill, no color (spec §6). */
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 10.5px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    padding: 3px 9px;
    border-radius: 0;
    background: transparent;
    border: 1px solid var(--color-border-primary);
    color: var(--color-text-secondary);
    line-height: 1.4;
  }

  .pill.editable {
    padding-right: 4px;
  }

  .pill-label {
    line-height: 1.4;
  }

  .pill-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--color-text-tertiary);
    border-radius: 0;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s ease, color 0.12s ease;
  }

  .pill:hover .pill-remove,
  .pill-remove:focus-visible {
    opacity: 1;
  }

  .pill-remove:hover {
    color: var(--color-danger);
  }

  .add-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px dashed var(--color-border-secondary);
    background: transparent;
    color: var(--color-text-tertiary);
    border-radius: 0;
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease;
  }

  .add-tag:hover {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .tag-input {
    font-family: var(--font-ui);
    font-size: 10.5px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    padding: 3px 9px;
    width: 110px;
    border-radius: 0;
    border: 1px solid var(--color-border-focus);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    outline: none;
  }

  .tag-input:focus {
    box-shadow: var(--shadow-focus-ring);
  }

  /* Attributes — button-triggered inline key/value editor. */
  .attrs {
    margin-top: 12px;
  }

  .chip-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 10.5px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    padding: 3px 9px;
    border-radius: 0;
    background: transparent;
    border: 1px solid var(--color-border-primary);
    color: var(--color-text-secondary);
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease;
  }

  .chip-toggle:hover,
  .chip-toggle.open {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .chip-toggle :global(svg) {
    color: var(--color-text-tertiary);
  }

  .chip-toggle:hover :global(svg),
  .chip-toggle.open :global(svg) {
    color: var(--color-interactive);
  }

  /* Condensed: tags + attributes collapse to a compact inline row of chips,
     each smaller than in the full masthead. */
  .compact-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
  }

  .compact-controls .chip-toggle {
    font-size: 9.5px;
    letter-spacing: 0.1em;
    gap: 5px;
    padding: 2px 8px;
  }

  .attrs-panel {
    margin-top: 10px;
    max-width: 420px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    border: 1px solid var(--color-border-strong);
    background: var(--color-surface-secondary);
  }

  .attr-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .attr-key {
    width: 110px;
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.02em;
    color: var(--color-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .attr-key-input {
    width: 110px;
    flex-shrink: 0;
    font-family: var(--font-mono);
  }

  .attr-value {
    flex: 1;
    min-width: 0;
  }

  .attr-key-input,
  .attr-value {
    font-size: 12px;
    padding: 4px 7px;
    border-radius: 0;
    border: 1px solid var(--color-border-primary);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    outline: none;
  }

  .attr-key-input:focus,
  .attr-value:focus {
    border-color: var(--color-border-focus);
    box-shadow: var(--shadow-focus-ring);
  }

  .attr-remove,
  .attr-add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    padding: 0;
    border-radius: 0;
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease, opacity 0.12s ease;
  }

  .attr-remove {
    border: none;
    background: transparent;
    color: var(--color-text-tertiary);
  }

  .attr-remove:hover {
    color: var(--color-danger);
  }

  .attr-add {
    border: 1px dashed var(--color-border-secondary);
    background: transparent;
    color: var(--color-text-tertiary);
  }

  .attr-add:hover:not(:disabled) {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .attr-add:disabled {
    opacity: 0.45;
    cursor: default;
  }

  /* Rule below masthead removed — the byline's strong bottom rule
     replaces it. Keep .rule hidden for backward compat. */
  .rule {
    display: none;
  }
</style>
