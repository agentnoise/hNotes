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
          bind:this={contentEl}
          onclick={handleContentClick}
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html renderedHtml}
        </div>
      {:else}
        <div class="note-viewer__empty-note">
          <p>This note is empty. Click Edit to add content.</p>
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

  /* Scrollable content area — §11 capped reading measure: 720px column,
     centered, 64px top padding. Mirrors the writing column in NoteEditor
     so a read/write toggle doesn't reflow the line breaks. */
  .note-viewer__content {
    flex: 1;
    overflow-y: auto;
    max-width: 720px;
    margin: 0 auto;
    padding: 64px 24px;
    font-size: 16.5px;
    line-height: 1.7;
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

  /* Empty note state (note selected but has no content) */
  .note-viewer__empty-note {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--color-text-tertiary);
    font-style: italic;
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

  .prose :global(h1),
  .prose :global(h2),
  .prose :global(h3),
  .prose :global(h4),
  .prose :global(h5),
  .prose :global(h6) {
    margin-top: 1.5em;
    margin-bottom: 0.5em;
    font-weight: 600;
    line-height: 1.3;
    color: var(--color-text-heading);
  }

  /* §11 — doc title: serif Source Serif 4, 40px / 1.15 / weight 500,
     letter-spacing -0.01em, color-text-heading, no bottom border. */
  .prose :global(h1) {
    font-family: var(--font-read);
    font-size: 40px;
    line-height: 1.15;
    font-weight: 500;
    letter-spacing: -0.01em;
    color: var(--color-text-heading);
    border-bottom: none;
    padding-bottom: 0;
  }

  .prose :global(h2) {
    font-size: 1.5rem;
    padding-bottom: 0.25rem;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .prose :global(h3) {
    font-size: 1.25rem;
  }

  .prose :global(h4) {
    font-size: 1.1rem;
  }

  .prose :global(p) {
    margin-top: 0;
    margin-bottom: 1em;
    line-height: 1.7;
    color: var(--color-text-primary);
  }

  .prose :global(a) {
    color: var(--color-text-link);
    text-decoration: none;
  }

  .prose :global(a:hover) {
    text-decoration: underline;
  }

  .prose :global(strong) {
    font-weight: 600;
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

  .prose :global(blockquote) {
    margin: 0 0 1em;
    padding: 0.5em 1em;
    border-left: 4px solid var(--color-border-secondary);
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
  }

  .prose :global(blockquote p) {
    margin-bottom: 0;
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

  /* Inline code */
  .prose :global(code) {
    font-family: var(--font-mono);
    font-size: 0.875em;
    padding: 0.2em 0.4em;
    background: var(--color-surface-tertiary);
    border-radius: var(--border-radius-sm);
    color: var(--color-danger);
  }

  /* Code blocks (override inline code styles) */
  .prose :global(pre) {
    margin: 0 0 1em;
    padding: 1em;
    border-radius: var(--border-radius-md);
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

  /* Images */
  .prose :global(img) {
    max-width: 100%;
    height: auto;
    border-radius: var(--border-radius-sm);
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
    font-size: 0.85em;
    font-style: italic;
    color: var(--color-text-secondary);
  }

  /* Wikilinks — styled differently from regular links */
  .prose :global(a.wikilink) {
    color: var(--color-text-wikilink);
    text-decoration: none;
    border-bottom: 1px dashed var(--color-text-wikilink);
    cursor: pointer;
    transition: color 0.15s ease, border-color 0.15s ease;
  }

  .prose :global(a.wikilink:hover) {
    color: var(--color-primary-accent-dark);
    border-bottom-style: solid;
    background: var(--color-primary-subtle-hover);
    border-radius: var(--border-radius-sm);
  }
</style>
