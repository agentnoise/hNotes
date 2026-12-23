<script lang="ts">
  /**
   * SettingsPages — Settings on the pages of the book: the list of sections
   * on the left (`side="left"`), the chosen one on the right. The sections are
   * the ones Classic shows in its window; `notebook-views.css` dresses them.
   */
  import type { Component } from 'svelte';
  import { getActiveSection, getRegistry, setActiveSection, loadActiveSection } from '@stores/settings.svelte';
  import { isOnePage, turnTo } from '@stores/notebook.svelte';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';

  interface Props {
    side: 'left' | 'right';
    onClose: () => void;
  }
  let { side, onClose }: Props = $props();

  loadActiveSection();

  const section = $derived(getRegistry().find((s) => s.id === getActiveSection()));
  let shown = $state.raw<{ id: string; Content: Component } | null>(null);
  let failed = $state(false);
  let page: HTMLElement | null = $state(null);

  $effect(() => {
    if (side !== 'right' || !section) return;
    const { id, component } = section;
    let left = false;
    failed = false;
    component()
      .then(({ default: Content }) => {
        if (left) return;
        shown = { id, Content };
        page?.scrollTo(0, 0);
      })
      .catch(() => {
        if (!left) failed = true;
      });
    return () => {
      left = true;
    };
  });

  function choose(id: string): void {
    setActiveSection(id);
    if (isOnePage()) turnTo('right');
  }
</script>

{#if side === 'left'}
  <nav class="insert" aria-label="Settings">
    <header class="insert__head">
      <h1 class="insert__title" tabindex="-1">Settings</h1>
      {#if isOnePage()}<button type="button" class="insert__close" onclick={onClose}>Close</button>{/if}
    </header>
    <ul class="sections">
      {#each getRegistry() as s (s.id)}
        <li>
          <button
            type="button"
            class="section"
            class:section--on={s.id === section?.id && !isOnePage()}
            aria-current={s.id === section?.id ? 'true' : undefined}
            onclick={() => choose(s.id)}
          >
            <span class="section__name">{s.label}</span>
            {#if s.about}<span class="section__about">{s.about}</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
  </nav>
{:else}
  <section class="insert settings-page" aria-label={section?.label ?? 'Settings'} bind:this={page}>
    <div class="bar" class:bar--one={isOnePage()}>
      {#if isOnePage()}
        <button type="button" class="insert__back" onclick={() => turnTo('left')}>
          <ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" /> Settings
        </button>
      {/if}
      <button type="button" class="insert__close" onclick={onClose}>Close</button>
    </div>
    {#if failed}
      <p role="alert">This page didn't load. Check the connection and choose it again.</p>
    {:else if shown && shown.id === section?.id}
      {#key shown.id}
        <div class="settings-page__body"><shown.Content /></div>
      {/key}
    {/if}
  </section>
{/if}

<style>
  .sections {
    list-style: none;
    margin: 0 -12px;
    padding: 0;
  }

  .section {
    display: block;
    width: 100%;
    padding: 9px 12px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }

  .section:hover {
    background: var(--color-surface-hover);
  }

  .section--on,
  .section--on:hover {
    background: var(--color-surface-active);
  }

  .section__name {
    display: block;
    font-size: 18px;
    font-weight: 700;
    line-height: 1.25;
  }

  .section__about {
    display: block;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  /** Level with the heading of the section. */
  .bar {
    float: right;
  }

  .bar--one {
    float: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: -16px 0 8px;
  }

  .settings-page__body {
    max-width: 760px;
  }
</style>
