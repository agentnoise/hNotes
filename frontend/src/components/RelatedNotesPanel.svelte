<script lang="ts">
  /**
   * RelatedNotesPanel — §51 Phase 3. A "Related notes" section at the end of
   * the note (inside NoteEditor's reading column, after the body) listing the
   * notes most similar to the open note, by cosine over stored embedding
   * vectors. It used to float bottom-right over the text. Renders nothing
   * unless semantic search is enabled for the workspace AND there are related
   * notes, so it stays out of the way when the feature is off or the note
   * isn't indexed yet.
   */
  import { getRelatedNotes } from '@api/client';
  import type { RelatedNote } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { isSemanticEnabled } from '@stores/search.svelte';
  import { openTab } from '@stores/tabs.svelte';

  interface Props {
    path: string;
  }
  let { path }: Props = $props();

  let related = $state<RelatedNote[]>([]);
  let requestId = 0;

  // Fetch neighbours whenever the open note changes (and semantic is on).
  $effect(() => {
    const currentPath = path;
    const enabled = isSemanticEnabled();
    related = [];
    if (!enabled || !currentPath) return;

    const id = ++requestId;
    const root = getActiveWorkspace()?.root_path;
    void getRelatedNotes(currentPath, root, 5)
      .then((results) => {
        if (id === requestId) related = results;
      })
      .catch(() => {
        // Best-effort — a missing index or transient error just hides the panel.
        if (id === requestId) related = [];
      });
  });

  function open(p: string): void {
    openTab(p, { preview: true });
  }
</script>

{#if related.length > 0}
  <section class="related" aria-label="Related notes">
    <h2 class="stat-heading">Related notes</h2>
    <ul class="stat-list">
      {#each related as note (note.path)}
        <li>
          <button class="stat-item related-item" onclick={() => open(note.path)} title={note.path}>
            <span class="related-text">
              <span class="stat-name related-title">{note.title}</span>
              {#if note.snippet}<span class="related-snippet">{note.snippet}</span>{/if}
            </span>
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .related {
    margin-top: 48px;
    padding-top: 18px;
    border-top: 1px solid var(--color-border-strong);
  }

  .related-item {
    align-items: flex-start;
  }

  .related-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .related-snippet {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }
</style>
