<script lang="ts">
  /**
   * StorageNotice — the storage warning for the open workspace, over the app
   * in either layout. "Not now" hides it until the next visit: what it warns
   * about can't be undone.
   */
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import StorageWarning from './StorageWarning.svelte';

  let hidden = $state<string | null>(null);
  const root = $derived(getActiveWorkspace()?.root_path);
</script>

{#if root && root !== hidden}
  <div class="storage-notice">
    <StorageWarning path={root}>
      {#snippet actions()}
        <button type="button" onclick={() => (hidden = root)}>Not now</button>
      {/snippet}
    </StorageWarning>
  </div>
{/if}

<style>
  .storage-notice {
    position: fixed;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: var(--z-index-toast);
    width: min(560px, calc(100vw - 24px));
    border-radius: 6px;
    box-shadow: var(--shadow-toast);
  }

  .storage-notice:empty {
    display: none;
  }
</style>
