<script lang="ts">
  /**
   * FolderTitle — the name at the top of the left page, after the folder's
   * icon. The icon opens the choice of its color, icon and picture.
   */
  import FolderGlyph from '@components/notebook/FolderGlyph.svelte';
  import FolderLook from '@components/notebook/FolderLook.svelte';
  import { beside } from '@utils/popover';

  interface Props {
    /** Folder path; '' for the workspace, which has no icon. */
    folder: string;
    name: string;
  }
  let { folder, name }: Props = $props();

  /** The folder whose look is being chosen; turning the page closes it. */
  let choosing = $state<string | null>(null);
  const open = $derived(folder !== '' && choosing === folder);
  let button: HTMLButtonElement | null = $state(null);
  let panel: HTMLElement | null = $state(null);

  $effect(() => {
    if (open) panel?.focus();
  });

  function onPointerDown(e: PointerEvent): void {
    const target = e.target as Element;
    // Choosing an own picture opens a window over this one.
    if (open && !panel?.contains(target) && !button?.contains(target) && !target.closest('.modal-overlay')) choosing = null;
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || (e.target as Element).closest('.modal-overlay')) return;
    e.stopPropagation();
    choosing = null;
    button?.focus();
  }
</script>

<svelte:window onpointerdowncapture={onPointerDown} />

<div class="folder-title">
  {#if folder}
    <button
      bind:this={button}
      type="button"
      class="folder-title__icon"
      aria-expanded={open}
      aria-label="Color, icon and picture of {name}"
      title="Color, icon and picture"
      onclick={() => (choosing = open ? null : folder)}
    >
      <FolderGlyph {folder} size={20} />
    </button>
  {/if}
  <h2 class="folder-page__name">{name}</h2>
</div>

{#if open}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={panel}
    use:beside={button}
    class="folder-title__look"
    role="dialog"
    aria-label="Color, icon and picture of {name}"
    tabindex="-1"
    onkeydown={onKeydown}
  >
    <FolderLook {folder} />
  </div>
{/if}

<style>
  .folder-title {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }

  .folder-title__icon {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: none;
    border-radius: 7px;
    background: var(--folder-color);
    color: var(--nb-on-tab);
    cursor: pointer;
  }

  .folder-title__icon:hover,
  .folder-title__icon[aria-expanded='true'] {
    box-shadow:
      0 0 0 2px var(--color-surface-primary),
      0 0 0 4px var(--folder-color);
  }

  .folder-page__name {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-family: var(--font-disp);
    font-size: 34px;
    font-weight: 800;
    line-height: 1.1;
    color: var(--color-text-heading);
    overflow-wrap: anywhere;
  }

  .folder-title__look {
    position: fixed;
    z-index: var(--z-index-dropdown);
    box-sizing: border-box;
    width: min(372px, calc(100vw - 12px));
    max-height: min(600px, calc(100dvh - 24px));
    overflow: auto;
    padding: 16px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    box-shadow: var(--shadow-dropdown);
    outline: none;
  }
</style>
