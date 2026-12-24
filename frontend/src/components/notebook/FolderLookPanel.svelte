<script lang="ts">
  /** FolderLookPanel — FolderLook in a small window beside `anchor`. */
  import { onMount } from 'svelte';
  import FolderLook from '@components/notebook/FolderLook.svelte';
  import { beside } from '@utils/popover';

  interface Props {
    folder: string;
    name: string;
    anchor: HTMLElement | null;
    onClose: () => void;
  }
  let { folder, name, anchor, onClose }: Props = $props();
  let panel: HTMLElement | null = $state(null);

  onMount(() => panel?.focus());

  function onPointerDown(e: PointerEvent): void {
    const target = e.target as Element;
    // Choosing an own picture opens a window over this one.
    if (!panel?.contains(target) && !anchor?.contains(target) && !target.closest('.modal-overlay')) onClose();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || (e.target as Element).closest('.modal-overlay')) return;
    e.stopPropagation();
    const back = anchor;
    onClose();
    back?.focus();
  }
</script>

<svelte:window onpointerdowncapture={onPointerDown} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={panel}
  use:beside={anchor}
  class="folder-look"
  role="dialog"
  aria-label="Color, icon and picture of {name}"
  tabindex="-1"
  onkeydown={onKeydown}
>
  <FolderLook {folder} />
</div>

<style>
  .folder-look {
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
