<script lang="ts" module>
  export interface PageMenuItem {
    label: string;
    run: () => void;
    /** For choices that can be on or off. */
    on?: boolean;
    disabled?: boolean;
    /** Starts a new group, with a line above it. */
    apart?: boolean;
  }
</script>

<script lang="ts">
  /** PageMenu — a button with a short menu, for the page and its tools. */
  import type { Snippet } from 'svelte';
  import MenuList from '@components/notebook/MenuList.svelte';

  interface Props {
    label: string;
    items: PageMenuItem[];
    /** Look of the button. */
    buttonClass?: string;
    disabled?: boolean;
    children: Snippet;
  }
  let { label, items, buttonClass = 'nb-icon', disabled = false, children }: Props = $props();

  let open = $state(false);
  let button: HTMLButtonElement | null = $state(null);
</script>

<button
  bind:this={button}
  type="button"
  class={buttonClass}
  {disabled}
  aria-haspopup="menu"
  aria-expanded={open}
  aria-label={label}
  title={label}
  onclick={() => (open = !open)}
>
  {@render children()}
</button>

{#if open}<MenuList {label} {items} anchor={button} onClose={() => (open = false)} />{/if}
