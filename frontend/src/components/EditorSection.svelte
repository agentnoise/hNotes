<script lang="ts">
  /**
   * EditorSection — Settings section for global editor preferences.
   *
   * Phase 1 holds a single preference: "Freeze masthead", which pins the note
   * masthead at the top of the editor while the body scrolls. The same toggle
   * is mirrored by the pin button in the masthead's byline row; both write the
   * global `editorPrefs` store.
   */
  import {
    isMastheadFrozen,
    setMastheadFrozen,
  } from '@stores/editorPrefs.svelte';

  const frozen = $derived(isMastheadFrozen());

  const OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'Masthead scrolls with the note' },
    { value: true, label: 'On', hint: 'Masthead stays pinned while scrolling' },
  ];
</script>

<div class="editor-section">
  <h3 class="section-heading">Editor</h3>

  <div class="pref-row">
    <span class="pref-label" id="masthead-freeze-label">Freeze masthead</span>
    <div class="seg" role="group" aria-labelledby="masthead-freeze-label">
      {#each OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={frozen === opt.value}
          aria-pressed={frozen === opt.value}
          onclick={() => setMastheadFrozen(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  <p class="pref-helper">
    Applies to the note editor. You can also toggle this from the pin button in
    a note's masthead.
  </p>
</div>

<style>
  .section-heading {
    font-family: var(--font-disp);
    font-size: 22px;
    font-weight: 600;
    color: var(--color-text-heading);
    margin: 0 0 18px;
  }

  .pref-row {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 8px;
  }

  .pref-label {
    flex-shrink: 0;
    width: 130px;
    padding-top: 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .seg {
    display: flex;
    gap: 8px;
    flex: 1;
  }

  .seg-option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    flex: 1;
    padding: 8px 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    cursor: pointer;
    text-align: left;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .seg-option:hover {
    border-color: var(--color-interactive);
  }

  .seg-option.active {
    border-color: var(--color-interactive);
    background: var(--color-surface-active);
  }

  .seg-option-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .seg-option.active .seg-option-label {
    color: var(--color-interactive);
  }

  .seg-option-hint {
    font-size: 11px;
    color: var(--color-text-secondary);
  }

  .pref-helper {
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 1.4;
    color: var(--color-text-tertiary);
  }
</style>
