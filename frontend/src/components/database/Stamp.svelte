<script lang="ts">
  /**
   * Stamp — the Almanac §7 status "rubber stamp".
   *
   * A bordered, uppercase ui chip with no fill that reads like an ink
   * stamp. Four variants:
   *  - `done`  → secondary ink border/text
   *  - `prog`  → accent red border/text
   *  - `todo`  → tertiary ink border/text
   *  - `stall` → dashed tertiary border/text
   *
   * Used both in table cells and on kanban cards.
   */

  type StampVariant = 'done' | 'prog' | 'todo' | 'stall';

  interface Props {
    variant?: StampVariant;
    children?: import('svelte').Snippet;
  }

  let { variant = 'todo', children }: Props = $props();
</script>

<span class="stamp stamp--{variant}">
  {@render children?.()}
</span>

<style>
  .stamp {
    font-family: var(--font-ui);
    font-weight: 700;
    font-size: 10px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    padding: 3px 9px;
    border: 1px solid var(--color-text-secondary);
    color: var(--color-text-secondary);
    display: inline-block;
    border-radius: 0;
    white-space: nowrap;
  }

  .stamp--done {
    border-color: var(--color-text-secondary);
    color: var(--color-text-secondary);
  }

  .stamp--prog {
    border-color: var(--color-interactive);
    color: var(--color-interactive);
  }

  .stamp--todo {
    border-color: var(--color-text-tertiary);
    color: var(--color-text-tertiary);
  }

  .stamp--stall {
    border-style: dashed;
    border-color: var(--color-text-tertiary);
    color: var(--color-text-tertiary);
  }
</style>