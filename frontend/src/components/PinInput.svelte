<script lang="ts">
  /**
   * PinInput — reusable N-digit pin entry with auto-advance, paste support,
   * arrow-key navigation, and focus management. Used by LockScreen and
   * PincodeSetup.
   *
   * The component fires `onComplete(value)` exactly when (a) the last digit
   * is typed and fills the input, (b) a paste fills all N boxes, or (c) the
   * user presses Enter while all N boxes are populated. The parent decides
   * what "complete" means (submit, advance step, etc.); it does not need a
   * bound value — the value is handed off via the callback.
   *
   * Each digit is a separate single-character `<input type="password">` so
   * the browser masks the entry without `-webkit-text-security` hacks.
   * Reset by remounting (e.g. `{#key step}<PinInput .../>{/key}`) — there
   * is no imperative clear method on purpose, so parent-owned identity is
   * the single source of truth for "which entry attempt is this".
   */
  import { onMount } from 'svelte';
  import { isPinComplete } from '@utils/pincodeInput';

  interface Props {
    /** Number of digit boxes. Default 4. */
    length?: number;
    /** Disable all inputs (e.g. while submitting or rate-limited). */
    disabled?: boolean;
    /** Focus the first box on mount. */
    autofocus?: boolean;
    /** Fired with the concatenated value when the user fills every box. */
    onComplete: (value: string) => void;
    /** ARIA label for the digit group container. */
    ariaLabel?: string;
  }

  let {
    length = 4,
    disabled = false,
    autofocus = false,
    onComplete,
    ariaLabel = 'Pincode digits',
  }: Props = $props();

  /** Per-digit values. Reassign the array (not in-place mutate) so Svelte
   *  reactivity picks up index updates. `length` is treated as fixed at
   *  mount — remount the component (e.g. via {#key}) to change pin length. */
  // svelte-ignore state_referenced_locally
  let digits = $state<string[]>(Array(length).fill(''));

  /** DOM refs — used for focus + value sync (input event runs before bind
   *  reflects, so we need direct DOM access during paste). */
  // svelte-ignore state_referenced_locally
  const inputs: (HTMLInputElement | null)[] = Array(length).fill(null);

  onMount(() => {
    if (autofocus) inputs[0]?.focus();
  });

  function setDigit(idx: number, value: string): void {
    const next = [...digits];
    next[idx] = value;
    digits = next;
  }

  function fireIfComplete(): void {
    if (isPinComplete(digits)) {
      onComplete(digits.join(''));
    }
  }

  function handleInput(idx: number, event: Event): void {
    const target = event.target as HTMLInputElement;
    // When a box is already filled and the user types another digit, the
    // input value momentarily becomes two chars — take the latest.
    const ch = target.value.slice(-1);
    if (!/^\d$/.test(ch)) {
      target.value = digits[idx];
      return;
    }
    setDigit(idx, ch);
    target.value = ch;
    if (idx < length - 1) {
      inputs[idx + 1]?.focus();
      inputs[idx + 1]?.select();
    } else {
      // Last digit just entered — let the queued state update settle then
      // notify the parent. Using a microtask via Promise.resolve avoids
      // calling onComplete with a stale digits array.
      void Promise.resolve().then(fireIfComplete);
    }
  }

  function handleKeyDown(idx: number, event: KeyboardEvent): void {
    if (event.key === 'Backspace') {
      if (digits[idx] === '' && idx > 0) {
        event.preventDefault();
        setDigit(idx - 1, '');
        inputs[idx - 1]?.focus();
      } else if (digits[idx] !== '') {
        setDigit(idx, '');
      }
      return;
    }
    if (event.key === 'ArrowLeft' && idx > 0) {
      event.preventDefault();
      inputs[idx - 1]?.focus();
      inputs[idx - 1]?.select();
      return;
    }
    if (event.key === 'ArrowRight' && idx < length - 1) {
      event.preventDefault();
      inputs[idx + 1]?.focus();
      inputs[idx + 1]?.select();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      fireIfComplete();
    }
  }

  function handlePaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = event.clipboardData?.getData('text') ?? '';
    const digitsOnly = text.replace(/\D/g, '').slice(0, length);
    if (digitsOnly.length === 0) return;
    const next = Array(length).fill('');
    for (let i = 0; i < digitsOnly.length; i++) {
      next[i] = digitsOnly[i];
    }
    digits = next;
    for (let i = 0; i < length; i++) {
      if (inputs[i]) inputs[i]!.value = next[i];
    }
    const focusIdx = Math.min(digitsOnly.length, length - 1);
    inputs[focusIdx]?.focus();
    if (digitsOnly.length === length) {
      void Promise.resolve().then(fireIfComplete);
    }
  }
</script>

<div class="pin-row" role="group" aria-label={ariaLabel}>
  {#each digits as digit, idx (idx)}
    <input
      class="pin-input"
      type="password"
      inputmode="numeric"
      autocomplete="off"
      maxlength="1"
      aria-label={`Digit ${idx + 1} of ${length}`}
      value={digit}
      {disabled}
      bind:this={inputs[idx]}
      oninput={(e) => handleInput(idx, e)}
      onkeydown={(e) => handleKeyDown(idx, e)}
      onpaste={handlePaste}
      onfocus={(e) => (e.currentTarget as HTMLInputElement).select()}
    />
  {/each}
</div>

<style>
  .pin-row {
    display: flex;
    justify-content: center;
    gap: 12px;
  }

  .pin-input {
    width: 48px;
    height: 56px;
    text-align: center;
    font-size: 24px;
    font-weight: 600;
    color: var(--color-text-primary, #374151);
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 8px;
    transition: border-color 0.12s ease-in-out, box-shadow 0.12s ease-in-out;
    outline: none;
  }

  .pin-input:focus {
    border-color: var(--color-interactive, #3b82f6);
    box-shadow: 0 0 0 3px var(--color-surface-active, #eff6ff);
  }

  .pin-input:disabled {
    background: var(--color-surface-secondary, #f9fafb);
    color: var(--color-text-tertiary, #9ca3af);
    cursor: not-allowed;
  }
</style>
