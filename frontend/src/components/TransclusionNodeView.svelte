<script lang="ts">
  /**
   * §61 Transclusion node view — renders an embedded note (or `#section`)
   * read-only inside the editor. Resolves the target, fetches it, slices the
   * section, and renders sanitized markdown HTML. The header opens the source.
   * Re-runs when the source set changes (notesRevision). Nested `![[…]]` inside
   * the embedded body render as plain links (renderMarkdown is one level deep),
   * which is the natural recursion guard; a direct self-embed is stubbed.
   */
  import { NodeViewWrapper } from 'svelte-tiptap';
  import type { NodeViewProps } from '@tiptap/core';
  import { resolveWikilink, noteNameFromPath } from '@utils/wikilinkResolver';
  import { resolveTransclusionBody } from '@utils/sectionSlice';
  import { renderMarkdown } from '@utils/markdown';
  import { getTree } from '@stores/fileTree.svelte';
  import { getEditingPath, getWorkspaceRoot } from '@stores/noteEditor.svelte';
  import { getNotesRevision } from '@stores/notesRevision.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { getNote } from '@api/client';

  const { node }: NodeViewProps = $props();

  const target = $derived((node.attrs.target as string) ?? '');
  const anchor = $derived((node.attrs.anchor as string | null) ?? null);
  const resolution = $derived(target ? resolveWikilink(target, getTree()) : null);
  const sourceName = $derived(resolution ? noteNameFromPath(resolution.path) : target);

  type Status = 'loading' | 'ok' | 'missing' | 'missing-section' | 'self' | 'error';
  let status = $state<Status>('loading');
  let html = $state('');

  $effect(() => {
    void getNotesRevision(); // live refresh on any note save
    const res = resolution;
    const selfRef = res?.exists && res.path === getEditingPath();
    const a = anchor;
    void target;

    if (selfRef) {
      status = 'self';
      return;
    }
    if (!res || !res.exists) {
      status = 'missing';
      return;
    }

    let cancelled = false;
    status = 'loading';
    const root = getWorkspaceRoot() || undefined;
    getNote(res.path, root)
      .then(({ content }) => {
        if (cancelled) return;
        const { body, missingSection } = resolveTransclusionBody(content, a);
        if (missingSection) {
          status = 'missing-section';
          return;
        }
        html = renderMarkdown(body, root);
        status = 'ok';
      })
      .catch(() => {
        if (!cancelled) status = 'error';
      });
    return () => {
      cancelled = true;
    };
  });

  function open(): void {
    if (resolution?.exists) openTab(resolution.path, { preview: true });
  }
</script>

<NodeViewWrapper
  as="div"
  class="transclusion"
  data-target={target}
  contenteditable="false"
>
  <div class="tc-head">
    <span class="tc-icon" aria-hidden="true">⧉</span>
    <button type="button" class="tc-source" onclick={open} disabled={!resolution?.exists}>
      {sourceName}{anchor ? ` › ${anchor}` : ''}
    </button>
  </div>

  {#if status === 'self'}
    <div class="tc-stub">A note can’t embed itself.</div>
  {:else if status === 'missing'}
    <div class="tc-stub">Note not found: <code>{target}</code></div>
  {:else if status === 'missing-section'}
    <div class="tc-stub">Section not found: <code>{anchor}</code></div>
  {:else if status === 'error'}
    <div class="tc-stub">Couldn’t load the embedded note.</div>
  {:else if status === 'loading'}
    <div class="tc-muted">Loading…</div>
  {:else}
    <!-- eslint-disable-next-line svelte/no-at-html-tags — sanitized by renderMarkdown -->
    <div class="tc-body prose">{@html html}</div>
  {/if}
</NodeViewWrapper>

<style>
  :global(.transclusion) {
    margin: 0.75em 0;
    border: 1px solid var(--color-border-primary);
    border-left: 3px solid var(--color-border-strong);
    border-radius: var(--border-radius-md, 6px);
    background: var(--color-surface-secondary);
    overflow: hidden;
  }
  .tc-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-tertiary);
    font-family: var(--font-ui);
    font-size: 11px;
  }
  .tc-icon {
    color: var(--color-text-tertiary);
  }
  .tc-source {
    background: transparent;
    border: none;
    padding: 0;
    cursor: pointer;
    color: var(--color-text-link);
    font: inherit;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .tc-source:disabled {
    color: var(--color-text-tertiary);
    cursor: default;
  }
  .tc-source:not(:disabled):hover {
    text-decoration: underline;
  }
  .tc-body {
    padding: 8px 14px;
  }
  .tc-stub,
  .tc-muted {
    padding: 8px 14px;
    font-size: 13px;
    color: var(--color-text-tertiary);
    font-style: italic;
  }
  .tc-stub code {
    font-style: normal;
  }
</style>
