<script lang="ts">
  /**
   * ToolButton — the shared Almanac editorial button (§5 `.eb`).
   *
   * One control used across every editor toolbar (markdown, whiteboard,
   * mindmap, handwritten). Three forms via `variant`:
   *  - `icon-only` (34×34 square) — single Lucide glyph, 18px / stroke 1.9
   *  - `icon-text` (icon + 12px/.1em/uppercase label, 7px gap)
   *  - `text` (label only — used for Paragraph ▾ and headings)
   *
   * Visual tokens: 32px height, transparent bg, --color-text-primary ink
   * (not secondary — must read clearly per spec §5). Hover swaps to
   * --color-surface-hover + accent red. `accent` paints text in the
   * brick-red accent (the lone red action — e.g. Chat). `active` =
   * accent red text + 2px underbar. Zero radius.
   */
  import type { Snippet } from 'svelte';

  interface Props {
    variant?: 'icon-only' | 'icon-text' | 'text';
    /** Brick-red accent (the lone red action — e.g. Chat). */
    accent?: boolean;
    /** Pressed/toggled state for sticky tools (active heading, active pen, etc.). */
    active?: boolean;
    /** Danger-red hover (e.g. Delete). */
    danger?: boolean;
    /** Heavier weight — used for H1/H2/H3 text buttons. */
    heading?: boolean;
    /** Serif variant — Paragraph ▾ trigger uses --font-read, no uppercase (§5 `.eb.serif`). */
    serif?: boolean;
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
    serif = false,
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
  class:serif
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
    color: var(--color-text-primary);
    border-radius: 0;
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    line-height: 1;
    white-space: nowrap;
    position: relative;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .tbtn:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .tbtn:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 1px;
  }

  .tbtn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  /* Icon-only variant: 34px square, centered glyph. */
  .tbtn.icon-only {
    width: 34px;
    padding: 0;
  }

  /* Icons render at 18px / stroke 1.9 (§5 + §11 sizing guard). */
  .tbtn :global(svg) {
    width: 18px;
    height: 18px;
    stroke-width: 1.9;
    flex-shrink: 0;
  }

  .tbtn.heading {
    font-weight: 700;
  }

  /* Active mark = accent red text + 2px underbar (§5 `.eb.on`). */
  .tbtn.active {
    color: var(--color-interactive);
  }
  .tbtn.active::after {
    content: '';
    position: absolute;
    left: 7px;
    right: 7px;
    bottom: 3px;
    height: 2px;
    background: var(--color-interactive);
  }
  .tbtn.active:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  /* Accent = the lone red action (Chat). Text is red in all states. */
  .tbtn.accent {
    color: var(--color-interactive);
  }
  .tbtn.accent:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }
  .tbtn.accent.active {
    color: var(--color-interactive);
  }
  .tbtn.accent.active::after {
    background: var(--color-interactive);
  }

  .tbtn.danger:hover:not(:disabled) {
    background: var(--color-danger-ghost);
    color: var(--color-danger);
  }

  /* Serif variant — Paragraph ▾ trigger: --font-read, no uppercase (§5 `.eb.serif`). */
  .tbtn.serif {
    font-family: var(--font-read);
    text-transform: none;
    letter-spacing: 0;
    font-weight: 500;
    font-size: 14px;
  }
</style>
