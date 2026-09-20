<script lang="ts">
  /**
   * PluginFenceEmbed (§69) — renders a plugin-registered fence renderer's
   * output into a host-owned container. The plugin only ever sees the code
   * string and this `<div>`; it cannot reach the editor document. A throwing
   * renderer is caught and shown as an inline error, never crashing the editor.
   */
  import { getPluginFenceRenderer } from '@utils/pluginFenceRenderers';

  const { language, source }: { language: string; source: string } = $props();

  let container = $state<HTMLElement | null>(null);
  let error = $state<string | null>(null);

  $effect(() => {
    const el = container;
    // Read `language`/`source` so the effect re-runs (and re-renders) on change.
    const lang = language;
    const code = source;
    if (!el) return;

    error = null;
    el.innerHTML = '';

    const render = getPluginFenceRenderer(lang);
    if (!render) return;

    let pluginCleanup: (() => void) | undefined;
    try {
      const ret = render(code, el);
      if (typeof ret === 'function') pluginCleanup = ret;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    return () => {
      if (pluginCleanup) {
        try {
          pluginCleanup();
        } catch {
          /* a plugin's cleanup throwing must not break teardown */
        }
      }
      el.innerHTML = '';
    };
  });
</script>

<div class="plugin-fence" bind:this={container}></div>
{#if error}
  <div class="plugin-fence__error" role="alert">
    <strong>{language} error:</strong> {error}
  </div>
{/if}

<style>
  .plugin-fence {
    margin: 0.5em 0;
  }

  .plugin-fence__error {
    margin: 1em 0;
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-danger);
    border-radius: var(--border-radius-md);
    background: var(--color-danger-light);
    color: var(--color-danger);
    font-size: 0.85rem;
  }
</style>
