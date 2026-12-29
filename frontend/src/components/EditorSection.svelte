<script lang="ts">
  /**
   * EditorSection — Settings section for global editor preferences.
   *
   * Holds global `editorPrefs` toggles:
   *  - "Keep the title in view" — pins the masthead while the body scrolls
   *    (also on the pin button at the top of a note).
   *  - "Drop cap" — large accent leader letter on a note's first paragraph.
   *  - "Picture on new notes" — a random picture at the top of each new note.
   *  - "Auto attributes" (§58) — seed new markdown notes with folder/name-scoped
   *    frontmatter attributes and tags (rule editor extracted to
   *    AutoAttributeRulesEditor).
   */
  import {
    isMastheadFrozen,
    setMastheadFrozen,
    isDropCapEnabled,
    setDropCapEnabled,
    getNewNotePicture,
    setNewNotePicture,
    type NewNotePicture,
    isAutoAttributesEnabled,
    setAutoAttributesEnabled,
  } from '@stores/editorPrefs.svelte';
  import AutoAttributeRulesEditor from '@components/AutoAttributeRulesEditor.svelte';

  const frozen = $derived(isMastheadFrozen());
  const dropCap = $derived(isDropCapEnabled());
  const autoAttrsOn = $derived(isAutoAttributesEnabled());

  const FREEZE_OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'The title scrolls away with the note' },
    { value: true, label: 'On', hint: 'The title stays at the top while you scroll' },
  ];

  const DROP_CAP_OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'The first paragraph starts like the others' },
    { value: true, label: 'On', hint: 'A large first letter on the first paragraph' },
  ];

  const PICTURE_OPTIONS: { value: NewNotePicture; label: string; hint: string }[] = [
    { value: 'off', label: 'Off', hint: 'New notes have no picture' },
    { value: 'artwork', label: 'Artwork', hint: 'One of the artworks in hnotes' },
    { value: 'uploads', label: 'My images', hint: 'An image added to this workspace' },
    { value: 'both', label: 'Both', hint: 'Any of them' },
  ];

  const AUTO_ATTRS_OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'New notes start without tags or attributes' },
    { value: true, label: 'On', hint: 'New notes get the tags and attributes set below' },
  ];
</script>

<div class="editor-section">
  <h3 class="section-heading">Editor</h3>

  <div class="pref-row">
    <span class="pref-label" id="masthead-freeze-label">Keep the title in view</span>
    <div class="seg" role="group" aria-labelledby="masthead-freeze-label">
      {#each FREEZE_OPTIONS as opt (opt.value)}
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

  <div class="pref-row">
    <span class="pref-label" id="drop-cap-label">Drop cap</span>
    <div class="seg" role="group" aria-labelledby="drop-cap-label">
      {#each DROP_CAP_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={dropCap === opt.value}
          aria-pressed={dropCap === opt.value}
          onclick={() => setDropCapEnabled(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  <div class="pref-row">
    <span class="pref-label" id="new-picture-label">Picture on new notes</span>
    <div class="seg seg--four" role="group" aria-labelledby="new-picture-label">
      {#each PICTURE_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={getNewNotePicture() === opt.value}
          aria-pressed={getNewNotePicture() === opt.value}
          onclick={() => setNewNotePicture(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  <div class="pref-row">
    <span class="pref-label" id="auto-attrs-label">Auto attributes</span>
    <div class="seg" role="group" aria-labelledby="auto-attrs-label">
      {#each AUTO_ATTRS_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={autoAttrsOn === opt.value}
          aria-pressed={autoAttrsOn === opt.value}
          onclick={() => setAutoAttributesEnabled(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if autoAttrsOn}
    <AutoAttributeRulesEditor />
  {/if}

  <p class="pref-helper">
    You can also keep the title in view with the button at the top of a note.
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

  .seg--four {
    display: grid;
    grid-template-columns: 1fr 1fr;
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
