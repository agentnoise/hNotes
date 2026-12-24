<script lang="ts">
  /** MenuList — the open menu of a PageMenu, or of a right click: a list of
   *  things to do beside `anchor`. */
  import { onMount } from 'svelte';
  import type { PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import { beside } from '@utils/popover';
  import Check from 'lucide-svelte/icons/check';

  interface Props {
    label: string;
    items: PageMenuItem[];
    anchor: HTMLElement | null;
    onClose: () => void;
  }
  let { label, items, anchor, onClose }: Props = $props();

  /** Room for a check mark, when there are choices to be on or off. */
  const checks = $derived(items.some((item) => item.on !== undefined));
  let menu: HTMLElement | null = $state(null);

  onMount(() => menu?.querySelector<HTMLElement>('button:not(:disabled)')?.focus());

  function close(): void {
    // Closing can take the anchor away with what it came from.
    const back = anchor;
    onClose();
    back?.focus();
  }

  function pick(item: PageMenuItem): void {
    close();
    item.run();
  }

  function onKeydown(e: KeyboardEvent): void {
    const entries = [...(menu?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') close();
    else if (e.key === 'Tab') onClose();
    else if (e.key === 'ArrowDown') entries[(at + 1) % entries.length]?.focus();
    else if (e.key === 'ArrowUp') entries.at(at - 1)?.focus();
    else return;
    e.stopPropagation();
    if (e.key !== 'Tab') e.preventDefault();
  }
</script>

<svelte:window
  onpointerdowncapture={(e) => {
    const target = e.target as Node;
    if (!menu?.contains(target) && !anchor?.contains(target)) onClose();
  }}
/>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div bind:this={menu} use:beside={anchor} class="page-menu" role="menu" aria-label={label} onkeydown={onKeydown}>
  {#each items as item (item.label)}
    <button
      type="button"
      class="page-menu__item"
      class:page-menu__item--apart={item.apart}
      role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={item.on}
      disabled={item.disabled}
      onclick={() => pick(item)}
    >
      {#if checks}<span class="page-menu__check">{#if item.on}<Check size={16} strokeWidth={2.4} />{/if}</span>{/if}
      {item.label}
    </button>
  {/each}
</div>

<style>
  .page-menu {
    position: fixed;
    z-index: var(--z-index-dropdown);
    min-width: 200px;
    max-height: 70dvh;
    overflow: auto;
    padding: 6px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    box-shadow: var(--shadow-dropdown);
  }

  .page-menu__item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 36px;
    padding: 4px 12px 4px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 16px;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  .page-menu__item--apart {
    margin-top: 13px;
  }
  .page-menu__item--apart::before {
    content: '';
    position: absolute;
    inset: -7px 6px auto;
    border-top: 1px solid var(--color-border-primary);
  }

  .page-menu__item:hover:enabled {
    background: var(--color-surface-hover);
  }

  .page-menu__item:disabled {
    color: var(--color-text-tertiary);
    cursor: default;
  }

  .page-menu__check {
    flex: none;
    display: flex;
    width: 18px;
  }

  @media (hover: none) {
    .page-menu__item {
      min-height: 44px;
    }
  }
</style>
