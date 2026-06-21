<script lang="ts">
  import { getCurrentMode, toggleMode } from '@stores/theme.svelte';

  let currentMode = $derived(getCurrentMode());

  /** Dark-theme modes — when active, show the sun icon (switch to light).
   *  Light-theme modes show the moon icon (switch to dark). */
  const darkModes: ReadonlySet<string> = new Set([
    'dark',
    'midnight-mint',
    'ancient-bronze',
    'almanac-night',
  ]);
  const isDark = $derived(darkModes.has(currentMode));

  /** Sun icon SVG for switching to light mode (shown in dark mode) */
  const sunIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;

  /** Moon icon SVG for switching to dark mode (shown in light mode) */
  const moonIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
</script>

<button
  class="theme-toggle-btn"
  onclick={toggleMode}
  title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
  aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
>
  {#if isDark}
    <!-- svelte-ignore security_html_source -->
    {@html sunIcon}
  {:else}
    <!-- svelte-ignore security_html_source -->
    {@html moonIcon}
  {/if}
</button>

<style>
  .theme-toggle-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    background: none;
    border: none;
    cursor: pointer;
    padding: 0;
    border-radius: 0;
    color: var(--color-text-primary);
    line-height: 1;
    transition: color 0.15s ease, background-color 0.15s ease;
  }

  .theme-toggle-btn:hover {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .theme-toggle-btn :global(svg) {
    width: 17px;
    height: 17px;
    stroke-width: 1.9;
    display: block;
  }
</style>
