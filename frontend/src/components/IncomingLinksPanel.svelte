<script lang="ts">
  /**
   * IncomingLinksPanel — "Linked from" at the end of a note: the notes and
   * databases with a link that opens it, each with the line the link is in.
   * Renders nothing when there are none.
   */
  import { getIncomingLinks } from '@api/links';
  import type { IncomingLink } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { noteNameFromPath } from '@utils/wikilinkResolver';
  import { overviewDisplayName } from '@utils/overviewNote';

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  /** Shown before "Show all". */
  const FIRST = 10;

  let links = $state<IncomingLink[]>([]);
  let showAll = $state(false);
  let shownPath = '';
  let requestId = 0;

  // Look again when another note opens, and when files are added, moved or
  // deleted (the tree reloads).
  $effect(() => {
    const currentPath = path;
    getTree();
    if (currentPath !== shownPath) {
      shownPath = currentPath;
      links = [];
      showAll = false;
    }
    const id = ++requestId;
    void getIncomingLinks(currentPath, getActiveWorkspace()?.root_path)
      .then((found) => {
        if (id === requestId) links = found;
      })
      .catch(() => {
        // Best-effort: the note itself is fine without the list.
        if (id === requestId) links = [];
      });
  });

  const visible = $derived(showAll ? links : links.slice(0, FIRST));
</script>

{#if links.length > 0}
  <section class="incoming" aria-label="Linked from">
    <h2 class="stat-heading">Linked from</h2>
    <ul class="stat-list">
      {#each visible as link (link.path)}
        <li>
          <button class="stat-item incoming-item" onclick={() => openTab(link.path, { preview: true })} title={link.path}>
            <span class="incoming-text">
              <span class="stat-name">{overviewDisplayName(link.path) ?? noteNameFromPath(link.path)}</span>
              {#if link.text}<span class="incoming-line">{link.text}</span>{/if}
            </span>
          </button>
        </li>
      {/each}
    </ul>
    {#if visible.length < links.length}
      <button class="show-all" onclick={() => (showAll = true)}>Show all {links.length}</button>
    {/if}
  </section>
{/if}

<style>
  .incoming {
    margin-top: 48px;
    padding-top: 18px;
    border-top: 1px solid var(--color-border-strong);
  }

  .incoming-item {
    align-items: flex-start;
  }

  .incoming-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .incoming-line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }

  .show-all {
    margin-top: 6px;
    padding: 4px 0;
    border: none;
    background: none;
    font-size: 12px;
    color: var(--color-interactive);
    cursor: pointer;
  }
</style>
