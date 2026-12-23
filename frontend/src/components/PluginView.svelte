<script lang="ts">
  /**
   * PluginView (§81) — a plugin's HTML view in a sandboxed frame.
   *
   * `sandbox="allow-scripts"` without `allow-same-origin` gives the frame an
   * opaque origin, and the server sends a CSP that blocks every load and
   * request, so the view can only talk to hnotes through `postMessage`,
   * answered by the broker (`@utils/pluginViewBroker`), which checks each
   * request against the plugin's manifest.
   *
   * A view could still navigate its own frame elsewhere; hnotes notices the
   * second load, closes the view and stops sending it anything.
   */
  import { untrack } from 'svelte';
  import {
    createViewBroker,
    pluginViewUrl,
    readThemeTokens,
    type PluginViewBroker,
    type PluginViewKind,
  } from '@utils/pluginViewBroker';
  import { callPluginEndpoint, getPluginDetail, updatePluginSettings } from '@api/client';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { isDarkNow } from '@stores/theme.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { initialFormValues, isSecretKey } from '@utils/pluginSettings';

  interface Props {
    pluginId: string;
    view: string;
    kind: PluginViewKind;
    endpoints: string[];
    language?: string;
    source?: string;
    notePath?: string | null;
    /** For a file view: the file it shows. */
    filePath?: string;
    /** Fill the parent's height instead of following the view's resize. */
    fill?: boolean;
    initialHeight?: number;
    title?: string;
    /** Called after the settings view saved settings. */
    onSaved?: () => void;
  }

  const {
    pluginId,
    view,
    kind,
    endpoints,
    language,
    source,
    notePath = null,
    filePath,
    fill = false,
    initialHeight = 160,
    title = 'Plugin view',
    onSaved,
  }: Props = $props();

  let frame = $state<HTMLIFrameElement | null>(null);
  let height = $state(untrack(() => initialHeight));
  let closed = $state(false);
  let loads = 0;
  let broker: PluginViewBroker | null = null;

  const src = $derived(pluginViewUrl(pluginId, view));

  function post(msg: Record<string, unknown>): void {
    if (closed) return;
    // An opaque-origin frame can only be addressed with '*'; the message
    // goes to this frame's window and nowhere else.
    frame?.contentWindow?.postMessage(msg, '*');
  }

  $effect(() => {
    const el = frame;
    if (!el) return;
    const root = getCurrentRootPath() || undefined;
    const b = createViewBroker(
      untrack(() => ({ pluginId, view, kind, endpoints, language, source, notePath, filePath })),
      {
        call: (endpoint, body) => callPluginEndpoint(pluginId, endpoint, body, root),
        getSettings: async () => {
          // What the form shows: saved values, else the manifest defaults.
          // Secret values never leave the server; only their names do.
          const d = await getPluginDetail(pluginId, root);
          const defs = d.setting_defs ?? [];
          const settings = Object.fromEntries(
            Object.entries({ ...initialFormValues(defs, d.settings), ...d.settings })
              .filter(([k]) => !isSecretKey(defs, k)),
          );
          return { settings, secrets_set: d.secrets_set ?? [] };
        },
        saveSettings: async (settings, secrets) => {
          await updatePluginSettings(pluginId, settings, root, secrets);
          onSaved?.();
        },
        openNote: (path) => openTab(path, { preview: true }),
        notify: (message) => showToast(message),
        resize: (h) => { height = h; },
        theme: () => readThemeTokens(isDarkNow()),
      },
      post,
    );
    broker = b;

    const onMessage = (e: MessageEvent): void => {
      if (closed || e.source !== el.contentWindow) return;
      void b.handle(e.data);
    };
    const onLoad = (): void => {
      loads += 1;
      if (loads > 1) {
        // The view left its page: stop talking to it.
        closed = true;
      }
    };
    window.addEventListener('message', onMessage);
    el.addEventListener('load', onLoad);
    return () => {
      window.removeEventListener('message', onMessage);
      el.removeEventListener('load', onLoad);
      broker = null;
    };
  });

  // Views get the new theme when the app's theme changes (it's set as
  // `data-theme` and, for custom themes, inline styles on <html>).
  $effect(() => {
    const observer = new MutationObserver(() => broker?.themeChanged());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    return () => observer.disconnect();
  });

  // Fence views get the new text when the fence changes.
  $effect(() => {
    const s = source;
    if (s !== undefined) untrack(() => broker?.update(s));
  });
</script>

{#if closed}
  <div class="plugin-view__closed" role="alert">
    This plugin view tried to leave its frame and was closed.
  </div>
{:else}
  <iframe
    bind:this={frame}
    class="plugin-view"
    {src}
    {title}
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
    loading="lazy"
    class:plugin-view--fill={fill}
    style:height={fill ? null : `${height}px`}
  ></iframe>
{/if}

<style>
  .plugin-view {
    display: block;
    width: 100%;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
  }

  .plugin-view--fill {
    height: 100%;
    border: none;
    border-radius: 0;
  }

  .plugin-view__closed {
    padding: 0.75rem 1rem;
    border: 1px solid var(--color-danger);
    border-radius: 6px;
    background: var(--color-danger-light);
    color: var(--color-danger);
    font-size: 0.85rem;
  }
</style>
