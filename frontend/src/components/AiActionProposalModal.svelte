<script lang="ts">
  /**
   * §63 AI Actions — proposal review modal.
   *
   * Shows the pending proposal for consent before it touches the note: tags as
   * removable chips, a summary as an editable textarea. Apply writes it to the
   * note's frontmatter; Dismiss discards it. Nothing is applied silently.
   */
  import {
    getProposal,
    clearProposal,
    type AiProposal,
  } from '@stores/aiActionProposal.svelte';
  import { applyProposal } from '@utils/aiActionRunner';
  import { showToast } from '@stores/toast.svelte';

  const proposal = $derived(getProposal());

  // Local editable copies, re-seeded whenever a new proposal opens.
  let tags = $state<string[]>([]);
  let summary = $state('');
  let seededFor = $state<AiProposal | null>(null);

  $effect(() => {
    if (proposal && proposal !== seededFor) {
      tags = [...(proposal.tags ?? [])];
      summary = proposal.summary ?? '';
      seededFor = proposal;
    }
  });

  const isTags = $derived(proposal?.action.output === 'tags');
  const canApply = $derived(isTags ? tags.length > 0 : summary.trim().length > 0);

  function removeTag(t: string): void {
    tags = tags.filter((x) => x !== t);
  }

  function apply(): void {
    if (!proposal || !canApply) return;
    const edited: AiProposal = isTags
      ? { action: proposal.action, tags }
      : { action: proposal.action, summary: summary.trim() };
    applyProposal(edited);
    clearProposal();
    showToast(isTags ? 'Tags added to the note.' : 'Summary added to the note.');
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      clearProposal();
    }
  }

  function onOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) clearProposal();
  }
</script>

{#if proposal}
  <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
  <div class="ap-overlay" onclick={onOverlayClick} onkeydown={onKeydown}>
    <div class="ap" role="dialog" aria-modal="true" aria-label={proposal.action.label}>
      <div class="ap-title">
        <span class="ap-icon">{proposal.action.icon}</span>
        {proposal.action.label}
      </div>

      {#if isTags}
        <p class="ap-hint">Proposed tags — remove any you don’t want, then apply.</p>
        {#if tags.length}
          <div class="ap-chips">
            {#each tags as t (t)}
              <span class="ap-chip">
                {t}
                <button type="button" class="ap-chip-x" title="Remove" onclick={() => removeTag(t)}>×</button>
              </span>
            {/each}
          </div>
        {:else}
          <p class="ap-empty">No tags left.</p>
        {/if}
      {:else}
        <p class="ap-hint">Proposed summary — edit if you like, then apply.</p>
        <textarea class="ap-summary" rows="4" bind:value={summary}></textarea>
      {/if}

      <div class="ap-actions">
        <button type="button" class="ap-btn" onclick={clearProposal}>Dismiss</button>
        <button type="button" class="ap-btn ap-btn-primary" disabled={!canApply} onclick={apply}>
          Apply
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .ap-overlay {
    position: fixed;
    inset: 0;
    background: var(--color-overlay);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 14vh;
    z-index: var(--z-index-modal);
    animation: ap-fade 0.12s ease-out;
  }
  .ap {
    width: min(520px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--modal-radius, 8px);
    box-shadow: var(--shadow-modal);
  }
  .ap-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 16px;
    font-weight: 700;
  }
  .ap-hint { margin: 0; font-size: 13px; color: var(--color-text-secondary); }
  .ap-empty { margin: 0; font-size: 13px; color: var(--color-text-tertiary); font-style: italic; }
  .ap-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .ap-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 6px 3px 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: 999px;
    background: var(--color-surface-secondary);
    font-size: 13px;
  }
  .ap-chip-x {
    border: none;
    background: none;
    cursor: pointer;
    color: var(--color-text-tertiary);
    font-size: 15px;
    line-height: 1;
    padding: 0 2px;
  }
  .ap-chip-x:hover { color: var(--color-danger); }
  .ap-summary {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm, 6px);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 14px;
    line-height: 1.5;
    resize: vertical;
  }
  .ap-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
  .ap-btn {
    padding: 6px 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--border-radius-sm, 6px);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    font-size: 13px;
  }
  .ap-btn:hover { background: var(--color-surface-hover); }
  .ap-btn-primary {
    background: var(--color-interactive);
    border-color: var(--color-interactive);
    color: var(--color-interactive-text, #fff);
  }
  .ap-btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }
  @keyframes ap-fade { from { opacity: 0; } to { opacity: 1; } }
</style>
