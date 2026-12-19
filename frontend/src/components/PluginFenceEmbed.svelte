<script lang="ts">
  /**
   * PluginFenceEmbed (§81) — renders a plugin's fence below the code block.
   *
   * - `endpoint` fences: the fence text is POSTed to the plugin's server code
   *   (`{ kind: "fence", language, source, note_path }`), which replies
   *   `{ "html": … }` or `{ "svg": … }` (or `{ "error": … }`). The markup is
   *   cleaned (`sanitizePluginHtml`) before it is shown. Calls are debounced
   *   while typing and the last results are cached.
   * - `view` fences: the plugin's HTML view in a sandboxed frame
   *   (`PluginView`), given the fence text over the message broker.
   *
   * Either way the plugin can't reach the editor document.
   */
  import { untrack } from 'svelte';
  import { callPluginEndpoint } from '@api/client';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import { getSelectedPath } from '@stores/selectedNote.svelte';
  import {
    sanitizePluginHtml,
    getRenderedFence,
    rememberRenderedFence,
    FENCES_STALE_EVENT,
    type PluginFence,
  } from '@utils/pluginFenceRenderers';
  import PluginView from './PluginView.svelte';

  const { fence, source }: { fence: PluginFence; source: string } = $props();

  const DEBOUNCE_MS = 400;

  let html = $state('');
  let error = $state<string | null>(null);
  let loading = $state(false);
  /** Bumped when the plugin's settings change, to draw again. */
  let stale = $state(0);

  $effect(() => {
    const id = fence.pluginId;
    const onStale = (e: Event): void => {
      if ((e as CustomEvent<string>).detail === id) stale += 1;
    };
    window.addEventListener(FENCES_STALE_EVENT, onStale);
    return () => window.removeEventListener(FENCES_STALE_EVENT, onStale);
  });

  /** Read the reply: `{ html }` / `{ svg }` / `{ error }`, or plain text. */
  function readReply(text: string): { markup?: string; error?: string } {
    try {
      const r = JSON.parse(text) as Record<string, unknown>;
      if (r && typeof r === 'object') {
        if (typeof r.error === 'string') return { error: r.error };
        if (typeof r.html === 'string') return { markup: r.html };
        if (typeof r.svg === 'string') return { markup: r.svg };
      }
    } catch {
      /* plain text */
    }
    return { error: 'the plugin sent no html or svg' };
  }

  $effect(() => {
    const f = fence;
    const endpoint = f.endpoint;
    if (!endpoint) return;
    const { pluginId, language } = f;
    const text = source;
    void stale;
    const notePath = untrack(getSelectedPath);
    const hit = getRenderedFence(f, text, notePath);
    if (hit !== undefined) {
      html = hit;
      error = null;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      loading = true;
      try {
        const reply = readReply(
          await callPluginEndpoint(
            pluginId,
            endpoint,
            { kind: 'fence', language, source: text, note_path: notePath },
            getCurrentRootPath() || undefined,
          ),
        );
        if (cancelled) return;
        if (reply.error !== undefined) {
          error = reply.error;
        } else {
          const clean = sanitizePluginHtml(reply.markup ?? '');
          rememberRenderedFence(f, text, notePath, clean);
          html = clean;
          error = null;
        }
      } catch (e) {
        if (!cancelled) error = e instanceof Error ? e.message : String(e);
      } finally {
        if (!cancelled) loading = false;
      }
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });
</script>

{#if fence.view}
  <div class="plugin-fence">
    <PluginView
      pluginId={fence.pluginId}
      view={fence.view}
      kind="fence"
      endpoints={fence.endpoints}
      language={fence.language}
      {source}
      notePath={getSelectedPath()}
      title="{fence.language} (plugin view)"
    />
  </div>
{:else}
  <!-- Cleaned by sanitizePluginHtml: no scripts, handlers, styles sheets,
       frames, forms or outside resources. -->
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  <div class="plugin-fence" class:plugin-fence--loading={loading} aria-busy={loading}>{@html html}</div>
  {#if error}
    <div class="plugin-fence__error" role="alert">
      <strong>{fence.language} error:</strong> {error}
    </div>
  {/if}
{/if}

<style>
  .plugin-fence {
    margin: 0.5em 0;
    overflow-x: auto;
  }

  .plugin-fence--loading {
    opacity: 0.6;
  }

  .plugin-fence__error {
    white-space: pre-wrap;
    margin: 1em 0;
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-danger);
    border-radius: var(--border-radius-md);
    background: var(--color-danger-light);
    color: var(--color-danger);
    font-size: 0.85rem;
  }
</style>
