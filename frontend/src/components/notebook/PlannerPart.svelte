<script lang="ts">
  /**
   * PlannerPart — a section of a planner page (Today, a folder's page): a rule,
   * the name in the margin and what is in it beside that. On a narrow page the
   * name goes above. The page around it has to be a size container.
   */
  import type { Snippet } from 'svelte';
  import Plus from 'lucide-svelte/icons/plus';

  interface Props {
    name: string;
    count?: number;
    /** The folder that the name opens. */
    folder?: string | null;
    onOpenFolder?: () => void;
    /** A button under the name. */
    add?: string;
    onAdd?: () => void;
    children: Snippet;
  }
  let { name, count, folder = null, onOpenFolder, add, onAdd, children }: Props = $props();
</script>

<section class="part" aria-label={name}>
  <div class="part__side">
    <h2 class="part__name">
      {#if folder}
        <button type="button" class="part__folder" title={folder} onclick={onOpenFolder}>{name}</button>
      {:else}
        {name}
      {/if}
      {#if count}<span class="part__count">{count}</span>{/if}
    </h2>
    {#if add}
      <button type="button" class="part__add" onclick={onAdd}>
        <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
        {add}
      </button>
    {/if}
  </div>
  <div class="part__body">{@render children()}</div>
</section>

<style>
  .part {
    display: grid;
    grid-template-columns: 146px minmax(0, 1fr);
    gap: 12px;
    padding: 14px 0 18px;
    border-top: 1px solid var(--color-border-interactive);
  }

  .part__name {
    margin: 4px 0 8px;
    font-size: 20px;
    font-weight: 800;
    line-height: 1.2;
    color: var(--color-text-heading);
  }

  .part__folder {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .part__folder:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .part__count {
    margin-left: 4px;
    font-size: 15px;
    font-weight: 500;
    color: var(--color-text-secondary);
  }

  .part__add {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 34px;
    padding: 0 11px 0 8px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }
  .part__add:hover {
    background: var(--color-surface-hover);
  }

  .part__body :global(ul) {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .part__body :global(p) {
    margin: 0;
    padding: 6px 10px;
    font-size: 15.5px;
    line-height: 1.45;
    color: var(--color-text-secondary);
  }

  .part__body :global(.link) {
    padding: 0;
    border: none;
    background: none;
    color: var(--color-text-link);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  @container (max-width: 470px) {
    .part {
      display: block;
      padding: 10px 0 14px;
    }
    .part__side {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 44px;
    }
    .part__name {
      margin: 0;
    }
    .part__body :global(p) {
      padding-inline: 0;
    }
  }

  @media (pointer: coarse) {
    .part__add {
      min-height: 44px;
    }
  }
</style>
