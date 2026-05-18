<script lang="ts">
  /**
   * AssetBrowser — reusable thumbnail grid for browsing existing workspace
   * images. Extracted from ImagePicker's Browse tab so both ImagePicker and
   * BannerImagePicker can share it.
   *
   * Loading, empty, and error states are handled here.
   * The parent decides what to do with the selected path.
   */
  import { listAssets } from '@api/client';
  import { getAssetUrl } from '@utils/assetUrls';
  import type { AssetEntry } from '@app-types/index';

  interface Props {
    workspaceRoot: string;
    selectedPath?: string;
    onSelect: (path: string) => void;
  }
  let { workspaceRoot, selectedPath = '', onSelect }: Props = $props();

  let assets = $state<AssetEntry[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let loadedRoot = $state('');

  async function loadAssets(root: string): Promise<void> {
    loading = true;
    error = null;
    try {
      const res = await listAssets(root || undefined);
      assets = res.assets;
      loadedRoot = root;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load images';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const root = workspaceRoot;
    if (root && (root !== loadedRoot) && !loading) {
      void loadAssets(root);
    }
  });
</script>

<div class="asset-browser-container">
  {#if loading}
    <div class="asset-browser-empty">Loading images…</div>
  {:else if error}
    <div class="asset-picker-error" role="alert">{error}</div>
  {:else if assets.length === 0}
    <div class="asset-browser-empty">No images yet. Upload one to get started.</div>
  {:else}
    <div class="asset-browser-grid" role="listbox" aria-label="Workspace images">
      {#each assets as asset (asset.path)}
        <button
          type="button"
          role="option"
          aria-selected={selectedPath === asset.path}
          class="asset-browser-item"
          class:selected={selectedPath === asset.path}
          title={asset.name}
          onclick={() => onSelect(asset.path)}
        >
          <img
            src={getAssetUrl(asset.path, workspaceRoot || undefined)}
            alt={asset.name}
            loading="lazy"
          />
        </button>
      {/each}
    </div>
  {/if}
</div>