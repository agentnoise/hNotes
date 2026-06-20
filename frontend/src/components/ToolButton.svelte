<script lang="ts">
  /**
   * ToolButton — the shared toolbar button (editorial redesign).
   *
   * One control used across every editor toolbar (markdown, whiteboard,
   * mindmap, handwritten). Three forms via `variant`:
   *  - `icon-only` (32×32 square) — single Lucide glyph
   *  - `icon-text` (icon + 13px/500 label, 7px gap)
   *  - `text` (label only — used for Paragraph ▾ and headings)
   *
   * Visual tokens: 32px height, transparent bg, --color-text-secondary;
   * hover swaps to --color-surface-hover + --color-text-primary.
   * `accent` paints text in --color-primary-medium (the lone accent action).
   */
  import type { Snippet } from 'svelte';

  interface Props {
    variant?: 'icon-only' | 'icon-text' | 'text';
    /** Violet accent (e.g. Chat action). */
    accent?: boolean;
    /** Pressed/toggled state for sticky tools (active heading, active pen, etc.). */
    active?: boolean;
    /** Danger-red hover (e.g. Delete). */
    danger?: boolean;
    /** Heavier weight — used for H1/H2/H3 text buttons. */
    heading?: boolean;
    disabled?: boolean;
    title?: string;
    ariaLabel?: string;
    ariaPressed?: boolean | undefined;
    onclick?: (e: MouseEvent) => void;
    children?: Snippet;
  }

  let {
    variant = 'icon-text',
    accent = false,
    active = false,
    danger = false,
    heading = false,
    disabled = false,
    title,
    ariaLabel,
    ariaPressed,
    onclick,
    children,
  }: Props = $props();
</script>

<button
  type="button"
  class="tbtn"
  class:icon-only={variant === 'icon-only'}
  class:icon-text={variant === 'icon-text'}
  class:text={variant === 'text'}
  class:accent
  class:active
  class:danger
  class:heading
  {disabled}
  {title}
  aria-label={ariaLabel}
  aria-pressed={ariaPressed}
  {onclick}
>
  {@render children?.()}
</button>

<style>
  .tbtn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    height: 32px;
    padding: 0 10px;
    border: none;
    background: transparent;
    color: var(--color-text-secondary);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .tbtn:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .tbtn:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 1px;
  }

  .tbtn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .tbtn.icon-only {
    width: 30px;
    padding: 0;
  }

  .tbtn.heading {
    font-weight: 600;
  }

  .tbtn.active {
    background: var(--color-primary-ghost);
    color: var(--color-primary);
  }
  .tbtn.active:hover:not(:disabled) {
    background: var(--color-primary-ghost-hover);
    color: var(--color-primary);
  }

  .tbtn.accent {
    color: var(--color-primary-medium);
  }
  .tbtn.accent:hover:not(:disabled) {
    background: var(--color-primary-ghost);
    color: var(--color-primary-medium);
  }

  .tbtn.danger:hover:not(:disabled) {
    background: var(--color-danger-ghost);
    color: var(--color-danger);
  }

  /* Lucide icons inside the button inherit currentColor. */
  .tbtn :global(svg) {
    flex-shrink: 0;
  }
</style>
