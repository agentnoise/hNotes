<script lang="ts">
  /**
   * LockScreen — full-page overlay shown when the user has a pincode set
   * but is not authenticated. Captures a 4-digit pincode and calls
   * `login()` from the auth store. App.svelte (37K) decides when to mount
   * this; this component does not manage its own visibility.
   *
   * Pincode entry: four single-character `<input type="password">` boxes
   * with numeric inputmode, auto-advance to the next box on input, and
   * paste support that distributes digits across all four. The 4th digit
   * auto-submits.
   *
   * Errors: wrong pin shakes the card and shows "Incorrect pincode";
   * rate-limit responses show a live countdown and disable inputs until
   * the lockout passes.
   */
  import { onMount } from 'svelte';
  import {
    login,
    isRateLimited,
    getRateLimitedUntil,
    setRateLimitedUntil,
  } from '@stores/auth.svelte';
  import { parseLoginError, rateLimitSecondsRemaining } from '@utils/authErrors';

  const PIN_LENGTH = 4;

  /** Per-digit values. Reassign the array entry to trigger reactivity. */
  let digits = $state<string[]>(Array(PIN_LENGTH).fill(''));

  /** DOM references for each digit input — needed for focus management. */
  const inputs: (HTMLInputElement | null)[] = Array(PIN_LENGTH).fill(null);

  let remember = $state(false);
  let errorMessage = $state<string | null>(null);
  let shake = $state(false);
  let submitting = $state(false);

  /** Drives the rate-limit countdown re-render. */
  let now = $state(Date.now());

  /** Concatenated pin string — empty string until all 4 digits are present. */
  const pin = $derived(digits.join(''));
  const locked = $derived(isRateLimited() && now < (getRateLimitedUntil() ?? 0));
  const inputsDisabled = $derived(submitting || locked);
  const countdown = $derived(rateLimitSecondsRemaining(getRateLimitedUntil(), now));

  $effect(() => {
    // Only run the timer while we're actively locked out — otherwise it's
    // wasted work and pulls `now` into the reactive graph for no reason.
    if (!locked) return;
    const id = window.setInterval(() => {
      now = Date.now();
    }, 250);
    return () => {
      window.clearInterval(id);
    };
  });

  $effect(() => {
    // When the lockout passes, clear the stored timestamp so a future
    // rate-limit-free attempt doesn't think we're still locked.
    if (getRateLimitedUntil() !== null && !locked) {
      setRateLimitedUntil(null);
    }
  });

  onMount(() => {
    inputs[0]?.focus();
  });

  function setDigit(idx: number, value: string): void {
    const next = [...digits];
    next[idx] = value;
    digits = next;
  }

  function handleInput(idx: number, event: Event): void {
    const target = event.target as HTMLInputElement;
    const raw = target.value;
    // Only the last typed character matters when the field already had content
    // and the user typed over the top of it.
    const ch = raw.slice(-1);
    if (!/^\d$/.test(ch)) {
      target.value = digits[idx];
      return;
    }
    setDigit(idx, ch);
    target.value = ch;
    if (idx < PIN_LENGTH - 1) {
      inputs[idx + 1]?.focus();
      inputs[idx + 1]?.select();
    } else {
      // Last digit just entered — fire submit.
      void submit();
    }
  }

  function handleKeyDown(idx: number, event: KeyboardEvent): void {
    if (event.key === 'Backspace') {
      if (digits[idx] === '' && idx > 0) {
        event.preventDefault();
        setDigit(idx - 1, '');
        inputs[idx - 1]?.focus();
      } else if (digits[idx] !== '') {
        // Default delete behavior — let the input clear, then sync state.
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
    if (event.key === 'ArrowRight' && idx < PIN_LENGTH - 1) {
      event.preventDefault();
      inputs[idx + 1]?.focus();
      inputs[idx + 1]?.select();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  }

  function handlePaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = event.clipboardData?.getData('text') ?? '';
    const digitsOnly = text.replace(/\D/g, '').slice(0, PIN_LENGTH);
    if (digitsOnly.length === 0) return;
    const next = Array(PIN_LENGTH).fill('');
    for (let i = 0; i < digitsOnly.length; i++) {
      next[i] = digitsOnly[i];
    }
    digits = next;
    // Sync DOM since the input event fires before bind reflects.
    for (let i = 0; i < PIN_LENGTH; i++) {
      if (inputs[i]) inputs[i]!.value = next[i];
    }
    const focusIdx = Math.min(digitsOnly.length, PIN_LENGTH - 1);
    inputs[focusIdx]?.focus();
    if (digitsOnly.length === PIN_LENGTH) {
      void submit();
    }
  }

  function clearPin(focusFirst: boolean = true): void {
    digits = Array(PIN_LENGTH).fill('');
    for (let i = 0; i < PIN_LENGTH; i++) {
      if (inputs[i]) inputs[i]!.value = '';
    }
    if (focusFirst) {
      inputs[0]?.focus();
    }
  }

  async function submit(): Promise<void> {
    if (submitting || locked) return;
    if (pin.length !== PIN_LENGTH) return;
    submitting = true;
    errorMessage = null;
    try {
      await login(pin, remember);
      // Success: parent unmounts this component when `authenticated` flips
      // to true. Nothing to do here.
    } catch (err) {
      const parsed = parseLoginError(err);
      errorMessage = parsed.message;
      if (parsed.lockoutUntilMs !== null) {
        setRateLimitedUntil(parsed.lockoutUntilMs);
        now = Date.now();
      }
      // Visual feedback + reset for another attempt.
      shake = true;
      window.setTimeout(() => {
        shake = false;
      }, 400);
      clearPin(true);
    } finally {
      submitting = false;
    }
  }
</script>

<div class="lock-screen" role="dialog" aria-modal="true" aria-labelledby="lock-title">
  <div class="lock-card" class:shake>
    <h1 id="lock-title" class="lock-title">hnotes</h1>
    <p class="lock-subtitle">Enter your pincode</p>

    <div class="pin-row" role="group" aria-label="Pincode digits">
      {#each digits as digit, idx (idx)}
        <input
          class="pin-input"
          type="password"
          inputmode="numeric"
          autocomplete="off"
          maxlength="1"
          aria-label={`Digit ${idx + 1} of ${PIN_LENGTH}`}
          value={digit}
          disabled={inputsDisabled}
          bind:this={inputs[idx]}
          oninput={(e) => handleInput(idx, e)}
          onkeydown={(e) => handleKeyDown(idx, e)}
          onpaste={handlePaste}
          onfocus={(e) => (e.currentTarget as HTMLInputElement).select()}
        />
      {/each}
    </div>

    <label class="remember-row">
      <input
        type="checkbox"
        bind:checked={remember}
        disabled={inputsDisabled}
      />
      <span>Remember me for 30 days</span>
    </label>

    {#if locked}
      <div class="rate-limit" role="alert" aria-live="polite">
        Too many attempts. Try again in {countdown}s.
      </div>
    {:else if errorMessage}
      <div class="error" role="alert" aria-live="polite">{errorMessage}</div>
    {/if}
  </div>
</div>

<style>
  .lock-screen {
    position: fixed;
    inset: 0;
    z-index: var(--z-index-modal, 1000);
    background: var(--color-surface-secondary, #f9fafb);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }

  .lock-card {
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 12px;
    box-shadow: var(--shadow-modal, 0 8px 32px rgba(0, 0, 0, 0.12));
    padding: 32px 40px;
    width: 100%;
    max-width: 380px;
    text-align: center;
  }

  .lock-card.shake {
    animation: shake 0.36s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
  }

  .lock-title {
    margin: 0 0 4px 0;
    font-size: 28px;
    font-weight: 700;
    color: var(--color-text-primary, #374151);
    letter-spacing: -0.5px;
  }

  .lock-subtitle {
    margin: 0 0 24px 0;
    color: var(--color-text-secondary, #6b7280);
    font-size: 14px;
  }

  .pin-row {
    display: flex;
    justify-content: center;
    gap: 12px;
    margin-bottom: 20px;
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

  .remember-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin-bottom: 16px;
    font-size: 13px;
    color: var(--color-text-secondary, #6b7280);
    cursor: pointer;
    user-select: none;
  }

  .remember-row input[type='checkbox'] {
    cursor: pointer;
  }

  .remember-row input[type='checkbox']:disabled {
    cursor: not-allowed;
  }

  .error,
  .rate-limit {
    font-size: 13px;
    line-height: 1.4;
    padding: 8px 12px;
    border-radius: 6px;
    margin-top: 4px;
  }

  .error {
    color: var(--color-danger, #dc2626);
    background: var(--color-surface-secondary, #f9fafb);
  }

  .rate-limit {
    color: var(--color-text-secondary, #6b7280);
    background: var(--color-surface-secondary, #f9fafb);
  }

  @keyframes shake {
    10%,
    90% {
      transform: translate3d(-1px, 0, 0);
    }
    20%,
    80% {
      transform: translate3d(2px, 0, 0);
    }
    30%,
    50%,
    70% {
      transform: translate3d(-4px, 0, 0);
    }
    40%,
    60% {
      transform: translate3d(4px, 0, 0);
    }
  }
</style>
