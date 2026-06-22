<script lang="ts">
  import { onMount, mount, unmount } from 'svelte';
  import {
    getContent,
    getModified,
    isLoading,
    getError,
    getCurrentPath,
  } from '@stores/noteViewer.svelte';
  import { isEditing, startEditing } from '@stores/noteEditor.svelte';
  import { renderMarkdown } from '@utils/markdown';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import { scanBacklinks, clearBacklinks } from '@stores/backlinks.svelte';
  import { getIsOpen as getWikilinkCreateOpen, getTargetName as getWikilinkTargetName, resolveWikilinkClick, handleConfirmCreate as handleWikilinkConfirmCreate, handleCancelCreate as handleWikilinkCancelCreate } from '@stores/wikilinkCreate.svelte';
  import BacklinksPanel from '@components/BacklinksPanel.svelte';
  import NoteMasthead from '@components/NoteMasthead.svelte';
  import { isDropCapEnabled } from '@stores/editorPrefs.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import DbQueryEmbed from '@components/database/DbQueryEmbed.svelte';
  import DatavizEmbed from '@components/dataviz/DatavizEmbed.svelte';
  import type { DatavizConfig } from '@app-types/index';

  // Import highlight.js dark theme CSS
  import 'highlight.js/styles/atom-one-dark.css';

  // Reactive derived values
  const content = $derived(getContent());
  const modified = $derived(getModified());
  const loading = $derived(isLoading());
  const error = $derived(getError());
  const currentPath = $derived(getCurrentPath());
  const editing = $derived(isEditing());

  // Rendered HTML from markdown content
  const renderedHtml = $derived(
    content ? renderMarkdown(content, getCurrentRootPath() || undefined) : '',
  );

  /** Display title for the masthead — leaf path with the extension stripped. */
  const mastheadTitle = $derived(deriveMastheadTitle(currentPath));

  /** Red kicker above the title — the parent folder path for context (spec §6). */
  const mastheadKicker = $derived(deriveMastheadKicker(currentPath));

  function deriveMastheadTitle(path: string | null): string {
    if (!path) return '';
    const leaf = path.includes('/') ? path.substring(path.lastIndexOf('/') + 1) : path;
    return leaf.replace(/\.(md|hnotesdb|whiteboard|diagram|wnote)$/, '');
  }

  /** Derive the kicker (parent folder path) for the masthead. */
  function deriveMastheadKicker(path: string | null): string {
    if (!path) return '';
    if (!path.includes('/')) return '';
    return path.substring(0, path.lastIndexOf('/'));
  }

  // Container for the rendered markdown body. Used to find dbquery placeholders
  // post-render and mount Svelte components into them.
  let contentEl: HTMLDivElement | null = $state(null);

  // Tracks the components mounted into placeholder divs so they can be cleanly
  // unmounted before each re-render and on component destroy.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mountedEmbeds: any[] = [];

  function unmountAllEmbeds(): void {
    for (const inst of mountedEmbeds) {
      try {
        unmount(inst);
      } catch {
        // ignore — component may already be torn down
      }
    }
    mountedEmbeds = [];
  }

  function hydrateEmbeds(): void {
    unmountAllEmbeds();
    if (!contentEl) return;

    const dbqueryPlaceholders = contentEl.querySelectorAll<HTMLElement>('[data-dbquery-embed]');
    dbqueryPlaceholders.forEach((el) => {
      const path = el.getAttribute('data-dbquery-path');
      const sql = el.getAttribute('data-dbquery-sql');
      if (!path || !sql) return;
      // Multi-source fences carry the full `@from` list as JSON and an
      // optional on-missing policy. Single-source notes have no
      // `data-dbquery-paths` attribute (or it's a single-element array);
      // the embed re-derives `isMulti` from the resulting `paths` prop.
      const pathsAttr = el.getAttribute('data-dbquery-paths');
      let paths: string[] | undefined;
      if (pathsAttr) {
        try {
          const parsed: unknown = JSON.parse(pathsAttr);
          if (Array.isArray(parsed) && parsed.every((p) => typeof p === 'string')) {
            paths = parsed as string[];
          }
        } catch {
          // Fall through — single-source mode based on `path` alone.
        }
      }
      const onMissingAttr = el.getAttribute('data-dbquery-on-missing');
      const onMissing =
        onMissingAttr === 'skip' || onMissingAttr === 'error' ? onMissingAttr : undefined;
      el.innerHTML = '';
      const inst = mount(DbQueryEmbed, {
        target: el,
        props: { path, sql, paths, onMissing },
      });
      mountedEmbeds.push(inst);
    });

    const datavizPlaceholders = contentEl.querySelectorAll<HTMLElement>('[data-dataviz-embed]');
    datavizPlaceholders.forEach((el) => {
      const path = el.getAttribute('data-dataviz-path');
      const configJson = el.getAttribute('data-dataviz-config');
      if (!path || !configJson) return;
      let config: DatavizConfig;
      try {
        config = JSON.parse(configJson) as DatavizConfig;
      } catch {
        return;
      }
      el.innerHTML = '';
      const inst = mount(DatavizEmbed, {
        target: el,
        props: { path, config },
      });
      mountedEmbeds.push(inst);
    });
  }

  // Re-hydrate whenever the rendered HTML changes. The $effect runs after the
  // DOM update because `contentEl` is bound to the same render pass.
  $effect(() => {
    void renderedHtml;
    queueMicrotask(hydrateEmbeds);
  });

  // Scan for backlinks when the current note changes
  $effect(() => {
    const path = currentPath;
    if (path) {
      scanBacklinks(path);
    } else {
      clearBacklinks();
    }
  });

  /** Handle clicks on wikilinks in the rendered markdown */
  function handleContentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;

    // Handle wikilink clicks
    const wikilinkEl = target.closest('[data-wikilink]');
    if (wikilinkEl) {
      event.preventDefault();
      const wikilinkTarget = wikilinkEl.getAttribute('data-wikilink');
      if (!wikilinkTarget) return;

      resolveWikilinkClick(wikilinkTarget);
    }
  }

  /** Enter edit mode for the current note */
  function handleEdit(): void {
    if (!currentPath) return;
    startEditing(currentPath, content, modified);
  }

  /** Handle keyboard shortcut for edit mode */
  function handleKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key === 'e') {
      event.preventDefault();
      if (!editing && currentPath) {
        handleEdit();
      }
    }
  }

  onMount(() => {
    document.addEventListener('keydown', handleKeydown);
    return () => {
      document.removeEventListener('keydown', handleKeydown);
      unmountAllEmbeds();
    };
  });
</script>

{#if !editing}
  <div class="note-viewer">
    {#if loading}
      <div class="note-viewer__loading">
        <div class="note-viewer__spinner"></div>
        <span>Loading note…</span>
      </div>
    {:else if error}
      <div class="note-viewer__error">
        {#if error === 'Note not found'}
          <h2>Note not found</h2>
          <p>The requested note could not be found.</p>
        {:else}
          <h2>Error loading note</h2>
          <p>{error}</p>
        {/if}
      </div>
    {:else if currentPath}
      {#if content}
        <div
          class="note-viewer__content prose"
          class:drop-cap={isDropCapEnabled()}
          bind:this={contentEl}
          onclick={handleContentClick}
        >
          {#if mastheadTitle}
            <NoteMasthead
              title={mastheadTitle}
              kicker={mastheadKicker}
              updated={modified}
              content={content}
            />
          {/if}
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html renderedHtml}
        </div>
      {:else}
        <div class="note-viewer__empty-note">
          {#if mastheadTitle}
            <NoteMasthead
              title={mastheadTitle}
              kicker={mastheadKicker}
              updated={modified}
              content=""
            />
          {/if}
          <p class="note-viewer__empty-hint">This note is empty. Click Edit to add content.</p>
        </div>
      {/if}
      <BacklinksPanel currentPath={currentPath} />
    {:else}
      <div class="note-viewer__empty">
        <p>Select a note to view its content</p>
      </div>
    {/if}
  </div>

  <ConfirmModal
    isOpen={getWikilinkCreateOpen()}
    title="Create Note?"
    message='Note "{getWikilinkTargetName()}" does not exist. Create it?'
    onConfirm={handleWikilinkConfirmCreate}
    onCancel={handleWikilinkCancelCreate}
    confirmLabel="Create"
  />
{/if}

<style>
  .note-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .note-viewer__modified {
    font-size: 0.75rem;
    color: var(--color-text-tertiary);
    white-space: nowrap;
  }

  /* Almanac reading measure (spec §6): 720px column, centered, padding
     54px 40px 80px. Mirrors the writing column in NoteEditor so a
     read/write toggle doesn't reflow the line breaks. */
  .note-viewer__content {
    flex: 1;
    overflow-y: auto;
    max-width: 720px;
    margin: 0 auto;
    padding: 54px 40px 80px;
    font-family: var(--font-read);
    font-size: 17px;
    line-height: 1.66;
    color: var(--color-text-primary);
    width: 100%;
  }

  /* Loading state */
  .note-viewer__loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-tertiary);
    gap: 1rem;
  }

  .note-viewer__spinner {
    width: 2rem;
    height: 2rem;
    border: 3px solid var(--color-spinner-border);
    border-top-color: var(--color-spinner-active);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .note-viewer__spinner {
      animation: none;
      border-top-color: var(--color-spinner-active);
    }
  }

  /* Error state */
  .note-viewer__error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-danger-bright);
    text-align: center;
  }

  .note-viewer__error h2 {
    margin: 0 0 0.5rem;
    font-size: 1.25rem;
  }

  .note-viewer__error p {
    margin: 0;
    color: var(--color-text-secondary);
  }

  /* Empty state (no note selected) */
  .note-viewer__empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--color-text-tertiary);
  }

  /* Empty note state — same measure column as a filled note so the
     masthead + the "click Edit to add content" hint stay aligned. */
  .note-viewer__empty-note {
    flex: 1;
    max-width: 720px;
    margin: 0 auto;
    padding: 54px 40px 80px;
    width: 100%;
    color: var(--color-text-tertiary);
  }

  .note-viewer__empty-hint {
    font-family: var(--font-ui);
    font-size: 13px;
    font-style: italic;
    margin: 0;
  }

  /* Database section */
  .note-viewer__database {
    border-top: 2px solid var(--color-db-border);
    min-height: 200px;
    max-height: 400px;
    overflow: auto;
  }
  /* ============================================
   * Prose / Markdown typography styles
   * ============================================ */

  /* Almanac prose typography (spec §6). Newsreader for titles/display,
     Source Serif 4 for body, Archivo Narrow small-caps for section
     heads, JetBrains Mono for bylines/meta. */

  /* Doc title: Newsreader 48/1.03/600 (rendered by NoteMasthead;
     .prose h1 is a fallback for inline H1s in the body). */
  .prose :global(h1),
  .prose :global(h2),
  .prose :global(h3),
  .prose :global(h4),
  .prose :global(h5),
  .prose :global(h6) {
    margin-top: 1.5em;
    margin-bottom: 0.5em;
    font-weight: 700;
    line-height: 1.3;
    color: var(--color-text-heading);
  }

  .prose :global(h1) {
    font-family: var(--font-disp);
    font-size: 48px;
    line-height: 1.03;
    font-weight: 600;
    letter-spacing: -0.018em;
    color: var(--color-text-heading);
    border-bottom: none;
    padding-bottom: 0;
    margin: 0 0 16px;
    max-width: 18ch;
  }

  /* Section heading: ui small-caps 13/.2em with a bottom 1px hair rule. */
  .prose :global(h2) {
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    line-height: 1.3;
    color: var(--color-text-primary);
    padding-bottom: 7px;
    border-bottom: 1px solid var(--color-border-primary);
    margin: 30px 0 12px;
  }

  .prose :global(h3) {
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--color-text-heading);
  }

  .prose :global(h4) {
    font-size: 1.1rem;
  }

  /* Body paragraphs — 17/1.66, text-wrap:pretty. Drop cap on the first
     paragraph's first letter (spec §6). */
  .prose :global(p) {
    margin: 0 0 18px;
    text-wrap: pretty;
    color: var(--color-text-primary);
  }
  /* Drop cap on the lead paragraph only. The `>` keeps it to a top-level
     paragraph (never a `<p>` nested in a list item, table cell or task), and
     `:first-of-type` targets the first such paragraph even when a masthead
     precedes it inside `.prose`. */
  .prose.drop-cap > :global(p.lead:first-letter),
  .prose.drop-cap > :global(p:first-of-type:first-letter) {
    font-family: var(--font-disp);
    font-weight: 600;
    float: left;
    font-size: 62px;
    line-height: 0.74;
    padding: 6px 9px 0 0;
    color: var(--color-interactive);
  }

  /* Links: accent red + 45%-opacity red border-bottom (spec §6). */
  .prose :global(a) {
    color: var(--color-interactive);
    text-decoration: none;
    border-bottom: 1px solid color-mix(in oklab, var(--color-interactive) 45%, transparent);
    transition: border-color 0.15s ease;
  }

  .prose :global(a:hover) {
    border-bottom-color: var(--color-interactive);
  }

  .prose :global(strong) {
    font-weight: 700;
    color: var(--color-text-heading);
  }

  .prose :global(em) {
    font-style: italic;
  }

  .prose :global(ul),
  .prose :global(ol) {
    padding-left: 1.5em;
    margin-top: 0;
    margin-bottom: 1em;
  }

  .prose :global(li) {
    margin-bottom: 0.25em;
    line-height: 1.6;
  }

  /* Blockquote: top 2px red rule + bottom 1px strong rule, Newsreader
     italic 20 (spec §6). */
  .prose :global(blockquote) {
    margin: 0 0 18px;
    padding: 14px 0;
    border-top: 2px solid var(--color-interactive);
    border-bottom: 1px solid var(--color-interactive);
    border-left: none;
    background: none;
    color: var(--color-text-primary);
    font-family: var(--font-disp);
    font-style: italic;
    font-size: 20px;
    line-height: 1.34;
  }

  .prose :global(blockquote p) {
    margin: 0;
    color: inherit;
  }

  /* Task list (checklist): 18px square box, zero radius, done = red. */
  .prose :global(ul.contains-task-list),
  .prose :global(ul[data-type='taskList']) {
    list-style: none;
    padding: 0;
    margin: 0 0 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .prose :global(li.task-list-item),
  .prose :global(li[data-type='taskItem']) {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 0;
    font-size: 16.5px;
  }
  .prose :global(input.task-list-item-checkbox),
  .prose :global(li[data-type='taskItem'] input[type='checkbox']) {
    appearance: none;
    width: 18px;
    height: 18px;
    border-radius: 0;
    border: 1.5px solid var(--color-text-secondary);
    background: transparent;
    margin: 0;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .prose :global(input.task-list-item-checkbox:checked),
  .prose :global(li[data-type='taskItem'] input[type='checkbox']:checked) {
    background: var(--color-interactive);
    border-color: var(--color-interactive);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: center;
    background-size: 12px 12px;
  }
  .prose :global(li.task-list-item input:checked ~ *),
  .prose :global(li[data-type='taskItem'][data-checked='true'] > div) {
    color: var(--color-text-tertiary);
    text-decoration: line-through;
  }

  .prose :global(hr) {
    border: none;
    border-top: 1px solid var(--color-border-primary);
    margin: 2em 0;
  }

  /* Core table styles live in theme.css (.prose :global(table), etc.). */
  .prose :global(table) {
    margin-bottom: 1em;
  }

  /* Inline code — mono, zero radius. */
  .prose :global(code) {
    font-family: var(--font-mono);
    font-size: 0.875em;
    padding: 0.2em 0.4em;
    background: var(--color-surface-tertiary);
    border-radius: 0;
    color: var(--color-danger);
  }

  /* Code blocks (override inline code styles) — zero radius. */
  .prose :global(pre) {
    margin: 0 0 1em;
    padding: 1em;
    border-radius: 0;
    overflow-x: auto;
    background: var(--color-code-background);
  }

  .prose :global(pre code) {
    padding: 0;
    background: none;
    color: inherit;
    font-size: 0.875rem;
    line-height: 1.5;
  }

  /* Images render full-measure, no radius (spec §6). */
  .prose :global(img) {
    max-width: 100%;
    height: auto;
    border-radius: 0;
  }

  /* Inline images rendered as <figure class="image-wrapper"> with an
      optional <figcaption class="image-caption"> (alt text). Mirrors the
      editor node view. Alignment is editor-only and not in markdown, so
      read-only images render at the default (left) flow position. */
  .prose :global(figure.image-wrapper) {
    margin: 0.75em 0;
    max-width: 100%;
  }
  .prose :global(figure.image-wrapper img) {
    display: block;
  }
  .prose :global(figcaption.image-caption) {
    margin-top: 4px;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--color-text-tertiary);
  }

  /* Wikilinks — accent red, dashed bottom (Almanac). */
  .prose :global(a.wikilink) {
    color: var(--color-interactive);
    text-decoration: none;
    border-bottom: 1px dashed var(--color-interactive);
    cursor: pointer;
    transition: color 0.15s ease, border-color 0.15s ease;
  }

  .prose :global(a.wikilink:hover) {
    border-bottom-style: solid;
    background: var(--color-surface-active);
  }
</style>
