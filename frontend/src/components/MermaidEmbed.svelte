<script lang="ts">
  /**
   * §52 Phase 2 — Mermaid diagram embed. Renders the `mermaid` fence's source
   * to SVG (lazy-loaded), debounced as the user edits, and re-renders on theme
   * change. Mirrors the dbquery/dataviz embed shape: the editable source lives
   * in the code block above; this shows the rendered diagram below.
   */
  import { renderMermaid, type MermaidTheme } from '@utils/mermaidLoader';
  import { isDarkNow } from '@stores/theme.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import OpenFigureButton from '@components/notebook/OpenFigureButton.svelte';

  interface Props {
    source: string;
  }
  let { source }: Props = $props();

  const theme = $derived<MermaidTheme>(isDarkNow() ? 'dark' : 'default');

  let svg = $state('');
  let error = $state<string | null>(null);
  let loading = $state(false);

  $effect(() => {
    const code = source.trim();
    const t = theme;
    if (!code) {
      svg = '';
      error = null;
      return;
    }
    let cancelled = false;
    const handle = setTimeout(async () => {
      loading = true;
      const result = await renderMermaid(code, t);
      if (cancelled) return;
      if ('svg' in result) {
        svg = result.svg;
        error = null;
      } else {
        error = result.error;
      }
      loading = false;
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  });
</script>

<div class="mermaid-embed" contenteditable="false">
  {#if error}
    <div class="me-error" role="alert"><strong>Mermaid:</strong> {error}</div>
  {:else if svg}
    <!-- eslint-disable-next-line svelte/no-at-html-tags — mermaid sanitizes (securityLevel: strict) -->
    <div class="me-svg">{@html svg}</div>
    {#if isNotebookLayout()}<OpenFigureButton figure={{ kind: 'svg', svg, caption: 'Diagram' }} />{/if}
  {:else if loading}
    <div class="me-muted">Rendering…</div>
  {/if}
</div>

<style>
  .mermaid-embed {
    position: relative;
    margin: 0.5em 0 0;
    display: flex;
    justify-content: center;
  }
  .me-svg :global(svg) {
    max-width: 100%;
    height: auto;
  }
  .me-error {
    width: 100%;
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-danger);
    border-radius: var(--border-radius-md);
    background: var(--color-danger-light);
    color: var(--color-danger);
    font-size: 0.85rem;
  }
  .me-muted {
    color: var(--color-text-tertiary);
    font-style: italic;
    font-size: 0.85rem;
  }
</style>
