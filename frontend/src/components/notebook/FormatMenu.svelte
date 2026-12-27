<script lang="ts" module>
  import type { Bold } from 'lucide-svelte';

  export interface FormatItem {
    label: string;
    icon: typeof Bold;
    on: boolean;
    run: () => void;
  }
</script>

<script lang="ts">
  /**
   * FormatMenu — how the text can look, in a small box over the page beside
   * the Format button. The editor keeps its cursor, unless the menu was opened
   * with the keyboard.
   */
  import { onMount } from 'svelte';
  import { beside } from '@utils/popover';

  interface Props {
    items: FormatItem[];
    anchor: HTMLElement;
    /** Opened with the keyboard: start on the first one. */
    byKey: boolean;
    onPick: (item: FormatItem) => void;
    onClose: () => void;
  }
  let { items, anchor, byKey, onPick, onClose }: Props = $props();

  const COLUMNS = 4;
  const STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS };

  let menu: HTMLElement | null = $state(null);
  const buttons = (): HTMLElement[] => [...(menu?.querySelectorAll<HTMLElement>('button') ?? [])];

  onMount(() => {
    if (byKey) buttons()[0]?.focus();
  });

  function onKeydown(e: KeyboardEvent): void {
    const inside = menu?.contains(document.activeElement) ?? false;
    if (e.key === 'Escape') {
      onClose();
      if (inside) anchor.focus();
    } else if (inside && e.key in STEPS) {
      const all = buttons();
      const at = all.indexOf(document.activeElement as HTMLElement);
      all[(at + STEPS[e.key] + all.length) % all.length]?.focus();
    } else if (inside && e.key === 'Tab') {
      onClose();
      anchor.focus();
      return;
    } else {
      // Typing goes on in the note.
      if (!inside && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) && document.activeElement !== anchor) onClose();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window
  onkeydowncapture={onKeydown}
  onpointerdowncapture={(e) => {
    const target = e.target as Node;
    if (!menu?.contains(target) && !anchor.contains(target)) onClose();
  }}
/>

<div bind:this={menu} use:beside={anchor} class="format-menu" role="menu" aria-label="Format">
  {#each items as item (item.label)}
    {@const Icon = item.icon}
    <button
      type="button"
      class="nb-icon"
      class:nb-icon--on={item.on}
      role="menuitemcheckbox"
      aria-checked={item.on}
      aria-label={item.label}
      title={item.label}
      tabindex="-1"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => onPick(item)}
    >
      <Icon size={19} strokeWidth={2} />
    </button>
  {/each}
</div>

<style>
  .format-menu {
    position: fixed;
    z-index: var(--z-index-dropdown);
    display: grid;
    grid-template-columns: repeat(4, auto);
    gap: 4px;
    padding: 8px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    box-shadow: var(--shadow-dropdown);
  }

  .format-menu .nb-icon {
    width: 42px;
    height: 40px;
  }

  @media (pointer: coarse) {
    .format-menu .nb-icon {
      width: 52px;
      height: 46px;
    }
  }
</style>
