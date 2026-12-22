<script lang="ts">
  /**
   * PasscodeField — one field for a PIN or password, with a show/hide button
   * and a submit button. Used by LockScreen, PincodeSetup and SecuritySection.
   *
   * It doesn't say how long the stored PIN is, and a password manager can fill
   * it. Reset it by remounting (`{#key step}<PasscodeField/>{/key}`): the parent
   * decides which entry attempt this is.
   */
  import { onMount } from 'svelte';
  import { newPasscodeProblem, normalizePasscode } from '@utils/passcode';

  interface Props {
    /** Accessible name of the field. */
    label: string;
    submitLabel: string;
    /** Choosing a new one: checks its length, and tells password managers. */
    isNew?: boolean;
    disabled?: boolean;
    autofocus?: boolean;
    onSubmit: (value: string) => void;
  }

  let {
    label,
    submitLabel,
    isNew = false,
    disabled = false,
    autofocus = false,
    onSubmit,
  }: Props = $props();

  let value = $state('');
  let visible = $state(false);
  let problem = $state<string | null>(null);
  let input: HTMLInputElement | null = null;

  onMount(() => {
    if (autofocus) input?.focus();
  });

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (disabled || value === '') return;
    problem = isNew ? newPasscodeProblem(value) : null;
    if (problem === null) onSubmit(normalizePasscode(value));
  }
</script>

<form class="passcode-form" onsubmit={submit}>
  <div class="passcode-box">
    <input
      class="passcode-input"
      type={visible ? 'text' : 'password'}
      name="password"
      autocomplete={isNew ? 'new-password' : 'current-password'}
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      aria-label={label}
      aria-invalid={problem !== null}
      bind:value
      bind:this={input}
      oninput={() => (problem = null)}
      {disabled}
    />
    <button
      class="toggle"
      type="button"
      aria-pressed={visible}
      aria-label={visible ? 'Hide what you typed' : 'Show what you typed'}
      onclick={() => (visible = !visible)}
      {disabled}
    >
      {visible ? 'Hide' : 'Show'}
    </button>
  </div>
  {#if problem}
    <div class="problem" role="alert">{problem}</div>
  {/if}
  <button class="btn-confirm submit" type="submit" disabled={disabled || value === ''}>
    {submitLabel}
  </button>
</form>

<style>
  .passcode-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    max-width: 300px;
    margin: 0 auto;
  }

  .passcode-box {
    display: flex;
    align-items: center;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    transition: border-color 0.12s ease-in-out, box-shadow 0.12s ease-in-out;
  }

  .passcode-box:focus-within {
    border-color: var(--color-interactive);
    box-shadow: 0 0 0 3px var(--color-surface-active);
  }

  .passcode-input {
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    /* Below 16px, iOS zooms the page when the field gets focus. */
    font-size: 16px;
    font-family: inherit;
    color: var(--color-text-primary);
    background: none;
    border: none;
    outline: none;
  }

  .toggle {
    padding: 6px 12px;
    font-size: 12px;
    color: var(--color-text-secondary);
    background: none;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .toggle:hover:not(:disabled) {
    color: var(--color-text-primary);
  }

  .toggle:focus-visible,
  .submit:focus-visible {
    outline: 2px solid var(--color-interactive);
    outline-offset: 2px;
  }

  .problem {
    font-size: 12px;
    color: var(--color-danger);
    text-align: left;
  }
</style>
