<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Callback when modal should close (Escape, overlay click) */
    onClose: () => void;
    /** Title for aria-labelledby */
    titleId?: string;
    /** Description for aria-describedby */
    descriptionId?: string;
    /** Optional extra class for the dialog element */
    dialogClass?: string;
    /** Whether clicking the overlay dismisses the modal (default: true) */
    closeOnOverlayClick?: boolean;
    /** The content takes the focus itself, as soon as it is there. */
    ownFocus?: boolean;
    /** Content snippet */
    children: Snippet;
  }

  let {
    isOpen,
    onClose,
    titleId = 'modal-title',
    descriptionId = 'modal-description',
    dialogClass = '',
    closeOnOverlayClick = true,
    ownFocus = false,
    children,
  }: Props = $props();

  /** Reference to the modal dialog element for focus trapping */
  let dialogEl: HTMLDivElement | null = $state(null);

  /** Previously focused element to restore focus on close */
  let previouslyFocusedEl: HTMLElement | null = null;

  /** Focusable elements within the modal */
  let focusableEls: HTMLElement[] = [];

  /** Find all focusable elements within the modal */
  function getFocusableElements(): HTMLElement[] {
    if (!dialogEl) return [];
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');
    return Array.from(dialogEl.querySelectorAll(selector));
  }

  /** Handle Tab key to trap focus within the modal */
  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key === 'Tab') {
      focusableEls = getFocusableElements();
      if (focusableEls.length === 0) return;

      const firstEl = focusableEls[0];
      const lastEl = focusableEls[focusableEls.length - 1];

      if (event.shiftKey) {
        // Shift+Tab: if focus is on first element, wrap to last
        if (document.activeElement === firstEl) {
          event.preventDefault();
          lastEl.focus();
        }
      } else {
        // Tab: if focus is on last element, wrap to first
        if (document.activeElement === lastEl) {
          event.preventDefault();
          firstEl.focus();
        }
      }
    }
  }

  /** Handle overlay click */
  function handleOverlayClick(event: MouseEvent): void {
    if (!closeOnOverlayClick) return;
    // Only close if the click was directly on the overlay, not on the dialog content
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  // Before the content is there and takes the focus.
  $effect.pre(() => {
    if (isOpen && ownFocus) previouslyFocusedEl = document.activeElement as HTMLElement;
  });

  // When modal opens, save previously focused element and focus the dialog
  $effect(() => {
    if (isOpen && ownFocus) return;
    if (isOpen) {
      previouslyFocusedEl = document.activeElement as HTMLElement;
      // Use requestAnimationFrame to ensure DOM is ready
      requestAnimationFrame(() => {
        focusableEls = getFocusableElements();
        if (focusableEls.length > 0) {
          focusableEls[0].focus();
        } else if (dialogEl) {
          dialogEl.focus();
        }
      });
    } else if (previouslyFocusedEl) {
      // Restore focus when modal closes
      previouslyFocusedEl.focus();
      previouslyFocusedEl = null;
    }
  });
</script>

{#if isOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
  <div
    class="modal-overlay"
    onclick={handleOverlayClick}
    onkeydown={handleKeydown}
  >
    <div
      class="modal-dialog {dialogClass}"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      tabindex="-1"
      bind:this={dialogEl}
    >
      {@render children()}
    </div>
  </div>
{/if}

<style>
  .modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: var(--color-overlay);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: var(--z-index-modal);
    animation: modal-fade-in 0.15s ease-out;
  }

  .modal-dialog {
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--modal-radius);
    padding: var(--modal-padding, 24px);
    max-width: var(--modal-max-width, 420px);
    width: 90%;
    box-shadow: var(--shadow-modal);
    animation: modal-fade-in 0.15s ease-out;
    outline: none;
  }

  @keyframes modal-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
</style>
