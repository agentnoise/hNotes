<script lang="ts" module>
  export interface PageMenuItem {
    label: string;
    run: () => void;
    /** For choices that can be on or off. */
    on?: boolean;
    disabled?: boolean;
  }
</script>

<script lang="ts">
  /** PageMenu — a button with a short menu, for the page and its tools. */
  import { tick, type Snippet } from 'svelte';
  import { beside } from '@utils/popover';
  import Check from 'lucide-svelte/icons/check';

  interface Props {
    label: string;
    items: PageMenuItem[];
    children: Snippet;
  }
  let { label, items, children }: Props = $props();

  let open = $state(false);
  let button: HTMLButtonElement | null = $state(null);
  let menu: HTMLElement | null = $state(null);

  async function show(): Promise<void> {
    open = true;
    await tick();
    menu?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }

  function close(): void {
    open = false;
    button?.focus();
  }

  function pick(item: PageMenuItem): void {
    close();
    item.run();
  }

  function onKeydown(e: KeyboardEvent): void {
    const entries = [...(menu?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') close();
    else if (e.key === 'Tab') open = false;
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
    if (open && !menu?.contains(target) && !button?.contains(target)) open = false;
  }}
/>

<button
  bind:this={button}
  type="button"
  class="nb-icon"
  class:nb-icon--on={open}
  aria-haspopup="menu"
  aria-expanded={open}
  aria-label={label}
  title={label}
  onclick={() => (open ? close() : void show())}
>
  {@render children()}
</button>

{#if open}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div bind:this={menu} use:beside={button} class="page-menu" role="menu" aria-label={label} onkeydown={onKeydown}>
    {#each items as item (item.label)}
      <button
        type="button"
        class="page-menu__item"
        role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'}
        aria-checked={item.on}
        disabled={item.disabled}
        onclick={() => pick(item)}
      >
        <span class="page-menu__check">{#if item.on}<Check size={16} strokeWidth={2.4} />{/if}</span>
        {item.label}
      </button>
    {/each}
  </div>
{/if}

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
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 36px;
    padding: 4px 12px 4px 6px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 16px;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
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
