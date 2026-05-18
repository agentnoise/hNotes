<script lang="ts">
  import { getCurrentMode, toggleMode } from '@stores/theme.svelte';

  // $derived(getCurrentMode()) correctly tracks the theme store's $state signal
  // because Svelte 5 tracks $state reads through function calls — no .value needed
  let currentMode = $derived(getCurrentMode());

  /** Sun icon SVG for switching to light mode (shown in dark mode) */
  const sunIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;

  /** Moon icon SVG for switching to dark mode (shown in light mode) */
  const moonIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
</script>

<button
  class="theme-toggle-btn"
  onclick={toggleMode}
  title={currentMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
  aria-label={currentMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
>
  {#if currentMode === 'dark'}
    <!-- svelte-ignore security_html_source -->
    {@html moonIcon}
  {:else}
    <!-- svelte-ignore security_html_source -->
    {@html sunIcon}
  {/if}
</button>

<style>
  .theme-toggle-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 4px;
    font-size: 14px;
    border-radius: var(--border-radius-sm);
    line-height: 1;
    color: var(--color-text-secondary, #6b7280);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: color 0.15s ease, background-color 0.15s ease;
  }

  .theme-toggle-btn:hover {
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
    color: var(--color-text-primary, #374151);
  }

  .theme-toggle-btn:focus-visible {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 2px;
  }

  .theme-toggle-btn :global(svg) {
    display: block;
  }
</style>
