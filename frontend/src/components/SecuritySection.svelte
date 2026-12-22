<script lang="ts">
  /**
   * SecuritySection — Settings panel for changing the PIN or password.
   *
   * No "Remove Pincode" option: per the 37D middleware contract, auth is
   * always on once a pincode is set. Removing it would re-open the API.
   *
   * Three-step inline form: current pin → new pin → confirm new pin →
   * `changePincode()`. Reuses PasscodeField, so it works like the
   * lock screen and first-run setup.
   *
   * Failure handling:
   *  - client-side mismatch (new vs confirm) → shake, back to "new" step
   *  - wrong current pin (server 401) → shake, back to "current" step
   *  - other server errors (400 validation, 500, network) → error toast,
   *    back to "current" step
   */
  import { onMount } from 'svelte';
  import { getAuthStatus, logout } from '@api/client';
  import { flushAutoSave } from '@stores/noteEditor.svelte';
  import { changePincode } from '@stores/auth.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { parseLoginError } from '@utils/authErrors';
  import PasscodeField from './PasscodeField.svelte';

  type Step = 'current' | 'new' | 'confirm' | 'submitting';

  let open = $state(false);
  let step = $state<Step>('current');
  let currentPin = $state<string>('');
  let newPin = $state<string>('');
  let errorMessage = $state<string | null>(null);
  let shake = $state(false);

  /** Bumped to remount the field between steps and on each retry. */
  let attemptKey = $state(0);

  /** The PIN dates from when 4 digits were enough. */
  let shortPin = $state(false);

  onMount(async () => {
    try {
      shortPin = (await getAuthStatus()).short_pin === true;
    } catch {
      // Only a suggestion; nothing to show without it.
    }
  });

  let signingOut = $state(false);

  /** Ends the session, then reloads so no notes stay in the page. */
  async function signOut(): Promise<void> {
    signingOut = true;
    try {
      await flushAutoSave();
      await logout();
      window.location.reload();
    } catch {
      signingOut = false;
      showToast("Couldn't sign out. Check your connection and try again.");
    }
  }

  function shakeOnce(): void {
    shake = true;
    window.setTimeout(() => {
      shake = false;
    }, 400);
  }

  function startChange(): void {
    open = true;
    step = 'current';
    currentPin = '';
    newPin = '';
    errorMessage = null;
    attemptKey++;
  }

  function cancel(): void {
    open = false;
    step = 'current';
    currentPin = '';
    newPin = '';
    errorMessage = null;
  }

  function handleCurrent(value: string): void {
    currentPin = value;
    errorMessage = null;
    step = 'new';
    attemptKey++;
  }

  function handleNew(value: string): void {
    newPin = value;
    errorMessage = null;
    step = 'confirm';
    attemptKey++;
  }

  function handleConfirm(value: string): void {
    if (value !== newPin) {
      errorMessage = "The new ones don't match. Try again.";
      shakeOnce();
      newPin = '';
      step = 'new';
      attemptKey++;
      return;
    }
    void submit();
  }

  async function submit(): Promise<void> {
    step = 'submitting';
    errorMessage = null;
    try {
      await changePincode(currentPin, newPin);
      showToast('Updated. Other devices were signed out.');
      shortPin = false;
      // Close the form and reset state — this session stays valid,
      // every other one was ended.
      open = false;
      step = 'current';
      currentPin = '';
      newPin = '';
    } catch (err) {
      const parsed = parseLoginError(err);
      errorMessage = parsed.message;
      shakeOnce();
      // Wrong current pin (server 401) is the most likely cause — bring
      // them back to step 1 so they re-enter the current pincode.
      currentPin = '';
      newPin = '';
      step = 'current';
      attemptKey++;
    }
  }

  const stepTitle = $derived(
    step === 'current'
      ? 'Enter your current PIN or password'
      : step === 'new'
        ? 'Choose a new one: at least 6 characters, digits or words'
        : step === 'confirm'
          ? 'Type the new one again'
          : 'Updating…',
  );
</script>

<div class="security-section">
  <h2 class="section-heading">Security</h2>

  <div class="row">
    <div class="row-label">
      <div class="row-title">PIN or password</div>
      <div class="row-hint">
        Unlocks hnotes. Keep it private: anyone who has it can read your notes.
        Changing it signs out your other devices.
      </div>
      {#if shortPin}
        <div class="row-hint short-pin">
          Yours was set when 4 digits were enough. A longer PIN or a password is
          much harder to guess.
        </div>
      {/if}
    </div>
    {#if !open}
      <button class="change-btn" type="button" onclick={startChange}>
        Change
      </button>
    {/if}
  </div>

  {#if open}
    <div class="change-form" class:shake>
      <p class="form-title">{stepTitle}</p>

      {#if step === 'submitting'}
        <div class="submitting">Updating…</div>
      {:else}
        {#key attemptKey}
          {#if step === 'current'}
            <PasscodeField
              label="Current PIN or password"
              submitLabel="Next"
              autofocus
              onSubmit={handleCurrent}
            />
          {:else if step === 'new'}
            <PasscodeField
              label="New PIN or password"
              submitLabel="Next"
              isNew
              autofocus
              onSubmit={handleNew}
            />
          {:else}
            <PasscodeField
              label="The new PIN or password again"
              submitLabel="Change"
              isNew
              autofocus
              onSubmit={handleConfirm}
            />
          {/if}
        {/key}
      {/if}

      {#if errorMessage}
        <div class="error" role="alert" aria-live="polite">{errorMessage}</div>
      {/if}

      <div class="form-actions">
        <button
          class="cancel-btn"
          type="button"
          onclick={cancel}
          disabled={step === 'submitting'}
        >
          Cancel
        </button>
        <div class="step-indicator" aria-hidden="true">
          <span class="step-dot" class:active={step === 'current'}></span>
          <span class="step-dot" class:active={step === 'new'}></span>
          <span class="step-dot" class:active={step === 'confirm'}></span>
        </div>
      </div>
    </div>
  {/if}

  <div class="row">
    <div class="row-label">
      <div class="row-title">This device</div>
      <div class="row-hint">
        Sign out here. The next visit asks for your PIN or password.
      </div>
    </div>
    <button class="change-btn" type="button" onclick={signOut} disabled={signingOut}>
      Sign out
    </button>
  </div>
</div>

<style>
  .security-section {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .section-heading {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 16px;
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: 8px;
  }

  .row-label {
    flex: 1;
    min-width: 0;
  }

  .row-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin-bottom: 4px;
  }

  .row-hint {
    font-size: 12px;
    color: var(--color-text-secondary);
    line-height: 1.5;
  }

  .short-pin {
    margin-top: 8px;
    color: var(--color-text-primary);
  }

  .change-btn {
    flex-shrink: 0;
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    cursor: pointer;
    transition: background 0.1s ease-in-out;
  }

  .change-btn:hover {
    background: var(--color-surface-hover);
  }

  .change-btn:focus-visible {
    outline: 2px solid var(--color-interactive);
    outline-offset: 2px;
  }

  .change-form {
    padding: 20px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 8px;
    text-align: center;
  }

  .change-form.shake {
    animation: shake 0.36s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
  }

  .form-title {
    margin: 0 0 16px 0;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-secondary);
  }

  .submitting {
    padding: 24px;
    font-size: 13px;
    color: var(--color-text-secondary);
  }

  .error {
    font-size: 12px;
    line-height: 1.4;
    color: var(--color-danger);
    background: var(--color-surface-secondary);
    padding: 8px 12px;
    border-radius: 6px;
    margin-top: 12px;
    text-align: left;
  }

  .form-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 16px;
  }

  .cancel-btn {
    background: none;
    border: none;
    color: var(--color-text-secondary);
    font-size: 13px;
    cursor: pointer;
    padding: 4px 8px;
    border-radius: 4px;
  }

  .cancel-btn:hover:not(:disabled) {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .cancel-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .cancel-btn:focus-visible {
    outline: 2px solid var(--color-interactive);
    outline-offset: 2px;
  }

  .step-indicator {
    display: flex;
    gap: 6px;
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
