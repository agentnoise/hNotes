<script lang="ts">
  /**
   * LockScreen — full-page overlay shown when the user has a pincode set
   * but is not authenticated. Captures a 4-digit pincode via PinInput and
   * calls `login()` from the auth store. App.svelte (37K) decides when to
   * mount this; this component does not manage its own visibility.
   *
   * Wrong pin shakes the card and shows "Incorrect pincode" via
   * parseLoginError(); rate-limit responses show a live countdown and
   * disable the input until the lockout passes. The PinInput is remounted
   * via `{#key attemptKey}` on each failed attempt so it starts clean
   * without an imperative clear path.
   */
  import {
    login,
    isRateLimited,
    getRateLimitedUntil,
    setRateLimitedUntil,
  } from '@stores/auth.svelte';
  import { parseLoginError, rateLimitSecondsRemaining } from '@utils/authErrors';
  import PinInput from './PinInput.svelte';

  let remember = $state(false);
  let errorMessage = $state<string | null>(null);
  let shake = $state(false);
  let submitting = $state(false);

  /** Bumped each time the user has to retry — drives PinInput remount so
   *  the digit boxes clear and the first one regains focus. */
  let attemptKey = $state(0);

  /** Drives the rate-limit countdown re-render. */
  let now = $state(Date.now());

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

  async function submit(pin: string): Promise<void> {
    if (submitting || locked) return;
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
      shake = true;
      window.setTimeout(() => {
        shake = false;
      }, 400);
      attemptKey++;
    } finally {
      submitting = false;
    }
  }
</script>

<div class="lock-screen" role="dialog" aria-modal="true" aria-labelledby="lock-title">
  <div class="lock-card" class:shake>
    <h1 id="lock-title" class="lock-title">hnotes</h1>
    <p class="lock-subtitle">Enter your pincode</p>

    {#key attemptKey}
      <PinInput
        length={4}
        autofocus
        disabled={inputsDisabled}
        onComplete={submit}
      />
    {/key}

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

  .remember-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin: 20px 0 16px;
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
