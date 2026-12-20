<script lang="ts">
  /**
   * A file a plugin's viewer opens (`pluginFile` tab, `/files/<path>`):
   * the plugin's view, sandboxed, filling the page, given the file's path.
   * See `@utils/pluginFileViewers`.
   */
  import PluginView from '@components/PluginView.svelte';
  import { fileExtension, getPluginViewer } from '@utils/pluginFileViewers';
  import { getPlugins } from '@stores/plugins.svelte';

  interface Props {
    path: string;
  }

  const { path }: Props = $props();

  const viewer = $derived(getPluginViewer(path));
  const name = $derived(path.split('/').pop() ?? path);
  const pluginName = $derived(
    viewer ? (getPlugins().find((p) => p.id === viewer.pluginId)?.name ?? viewer.pluginId) : '',
  );
</script>

<div class="plugin-file">
  <div class="plugin-file__bar">
    <span class="plugin-file__name" title={path}>{name}</span>
    {#if viewer}
      <span class="plugin-file__by">{viewer.label} · {pluginName}</span>
    {/if}
  </div>
  <div class="plugin-file__body">
    {#if viewer}
      {#key `${viewer.pluginId}:${viewer.view}:${path}`}
        <PluginView
          pluginId={viewer.pluginId}
          view={viewer.view}
          kind="file"
          endpoints={viewer.endpoints}
          filePath={path}
          fill
          title={`${viewer.label}: ${name}`}
        />
      {/key}
    {:else}
      <div class="app-empty-state">
        <p>No plugin enabled in this workspace opens .{fileExtension(path)} files.</p>
        <p class="plugin-file__hint">Enable one in Settings → Plugins.</p>
      </div>
    {/if}
  </div>
</div>

<style>
  .plugin-file {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--color-surface-primary);
  }

  .plugin-file__bar {
    display: flex;
    align-items: baseline;
    gap: 12px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--color-border-primary);
    font-size: 0.85rem;
  }

  .plugin-file__name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .plugin-file__by,
  .plugin-file__hint {
    color: var(--color-text-secondary);
  }

  .plugin-file__body {
    flex: 1;
    min-height: 0;
  }
</style>
