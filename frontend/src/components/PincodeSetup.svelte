<script lang="ts">
  /**
   * PincodeSetup — first-run full-page overlay shown when the server has no
   * pincode yet (`pincodeSet === false`). Two-step flow:
   *   1. "Choose a PIN or password" — the user types one
   *   2. "Type it again" — the user confirms it
   * On match → `setupPincode()` from the auth store creates the pin and a
   * session in one call. On mismatch → shake, error, snap back to step 1.
   *
   * App.svelte (37K) decides when to mount this; success is signalled by
   * the auth store's `pincodeSet` and `authenticated` both becoming true,
   * at which point the parent unmounts this overlay and reveals the app.
   *
   * Shares its look and field with LockScreen via PasscodeField. Mirrors LockScreen's rate-limit UX:
   * a 429 response from the backend drives a live `countdown` and disables
   * the input via `locked` until the lockout passes. Without this, an
   * attacker who reaches the setup endpoint while it's being rate-limited
   * can keep retrying — the backoff only matters if the UI actually
   * blocks them.
   */
  import { setupPincode } from '@stores/auth.svelte';
  import { formatWait, parseLoginError, rateLimitSecondsRemaining } from '@utils/authErrors';
  import PasscodeField from './PasscodeField.svelte';
  import { MIN_PASSCODE_CHARS } from '@utils/passcode';
  import {
    isRateLimited,
    getRateLimitedUntil,
    setRateLimitedUntil,
  } from '@stores/auth.svelte';

  type Step = 'create' | 'confirm';

  let step = $state<Step>('create');
  let firstPin = $state<string>('');
  let errorMessage = $state<string | null>(null);
  let shake = $state(false);
  let submitting = $state(false);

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

  /** Bumped each time we mount a fresh field — either on initial render,
   *  on advance to "confirm", or on mismatch (snap back to "create"). The
   *  parent owns identity, so the field needs no way to clear it. */
  let attemptKey = $state(0);

  function shakeOnce(): void {
    shake = true;
    window.setTimeout(() => {
      shake = false;
    }, 400);
  }

  function handleCreate(value: string): void {
    if (locked) return;
    firstPin = value;
    errorMessage = null;
    step = 'confirm';
    attemptKey++;
  }

  function handleConfirm(value: string): void {
    if (submitting || locked) return;
    if (value !== firstPin) {
      errorMessage = "They don't match. Try again.";
      shakeOnce();
      // Snap back to step 1 so the user re-enters both, not just confirm —
      // a typo'd first pin is more likely than a typo'd confirm pin, and
      // forcing both keeps the "they must agree" contract explicit.
      firstPin = '';
      step = 'create';
      attemptKey++;
      return;
    }
    void submit(value);
  }

  async function submit(pin: string): Promise<void> {
    if (submitting || locked) return;
    submitting = true;
    errorMessage = null;
    try {
      await setupPincode(pin);
      // Success: auth store flips pincodeSet=true and authenticated=true;
      // parent unmounts this overlay.
    } catch (err) {
      // Most likely cause: someone else set a pincode in another tab between
      // status-check and submit (race). Backend returns 400 "Pincode already
      // set". Surface the message; user has to refresh to reach the lock
      // screen. Other errors (network, 500) also flow through here.
      const parsed = parseLoginError(err);
      errorMessage = parsed.message;
      if (parsed.lockoutUntilMs !== null) {
        setRateLimitedUntil(parsed.lockoutUntilMs);
        now = Date.now();
      }
      shakeOnce();
      firstPin = '';
      step = 'create';
      attemptKey++;
    } finally {
      submitting = false;
    }
  }

  function goBack(): void {
    if (submitting || locked) return;
    firstPin = '';
    errorMessage = null;
    step = 'create';
    attemptKey++;
  }
</script>

<div class="setup-screen" role="dialog" aria-modal="true" aria-labelledby="setup-title">
  <div class="setup-card" class:shake>
    <h1 id="setup-title" class="setup-title">hnotes</h1>

    {#if step === 'create'}
      <p class="setup-subtitle">Choose a PIN or password</p>
      <p class="setup-hint">At least {MIN_PASSCODE_CHARS} characters: digits, or any words you like.</p>
    {:else}
      <p class="setup-subtitle">Type it again</p>
      <p class="setup-hint">To make sure there are no typos.</p>
    {/if}

    {#key attemptKey}
      {#if step === 'create'}
        <PasscodeField
          label="New PIN or password"
          submitLabel="Next"
          isNew
          autofocus
          disabled={inputsDisabled}
          onSubmit={handleCreate}
        />
      {:else}
        <PasscodeField
          label="The same PIN or password again"
          submitLabel="Finish"
          isNew
          autofocus
          disabled={inputsDisabled}
          onSubmit={handleConfirm}
        />
      {/if}
    {/key}

    {#if step === 'confirm' && !submitting && !locked}
      <button class="back-link" type="button" onclick={goBack}>
        ← Start over
      </button>
    {/if}

    {#if locked}
      <div class="rate-limit" role="alert" aria-live="polite">
        Too many attempts. Try again in {formatWait(countdown)}.
      </div>
    {:else if errorMessage}
      <div class="error" role="alert" aria-live="polite">{errorMessage}</div>
    {/if}

    <div class="step-indicator" aria-hidden="true">
      <span class="step-dot" class:active={step === 'create'}></span>
      <span class="step-dot" class:active={step === 'confirm'}></span>
    </div>
  </div>
</div>

<style>
  .setup-screen {
    position: fixed;
    inset: 0;
    z-index: var(--z-index-modal, 1000);
    background: var(--color-surface-secondary);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }

  .setup-card {
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 12px;
    box-shadow: var(--shadow-modal);
    padding: 32px 40px;
    width: 100%;
    max-width: 380px;
    text-align: center;
  }

  .setup-card.shake {
    animation: shake 0.36s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
  }

  .setup-title {
    margin: 0 0 4px 0;
    font-size: 28px;
    font-weight: 700;
    color: var(--color-text-primary);
    letter-spacing: -0.5px;
  }

  .setup-subtitle {
    margin: 0 0 4px 0;
    color: var(--color-text-primary);
    font-size: 14px;
    font-weight: 600;
  }

  .setup-hint {
    margin: 0 0 24px 0;
    color: var(--color-text-secondary);
    font-size: 13px;
  }

  .back-link {
    margin-top: 16px;
    background: none;
    border: none;
    color: var(--color-interactive);
    font-size: 13px;
    cursor: pointer;
    padding: 4px 8px;
    border-radius: 4px;
  }

  .back-link:hover {
    background: var(--color-surface-secondary);
  }

  .back-link:focus-visible {
    outline: 2px solid var(--color-interactive);
    outline-offset: 2px;
  }

  .error {
    font-size: 13px;
    line-height: 1.4;
    padding: 8px 12px;
    border-radius: 6px;
    margin-top: 16px;
    color: var(--color-danger);
    background: var(--color-surface-secondary);
  }

  .rate-limit {
    font-size: 13px;
    line-height: 1.4;
    padding: 8px 12px;
    border-radius: 6px;
    margin-top: 16px;
    color: var(--color-text-secondary);
    background: var(--color-surface-secondary);
  }

  .step-indicator {
    display: flex;
    justify-content: center;
    gap: 6px;
    margin-top: 20px;
  }

  .step-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-border-primary);
    transition: background 0.12s ease-in-out;
  }

  .step-dot.active {
    background: var(--color-interactive);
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
