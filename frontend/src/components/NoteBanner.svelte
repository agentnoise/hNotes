<script lang="ts">
  /**
   * NoteBanner — displays a banner image header above the note editor.
   * When a note has a `banner` field in its YAML frontmatter, this component
   * renders the image at the top of the note view. Notes without a banner
   * render nothing — no gradient, no placeholder, no reserved space.
   *
   * Clicking the banner triggers onSetBanner so the parent can show a prompt
   * to change or remove the banner image path.
   *
   * Props:
   *   banner — the relative path to the banner image (from frontmatter), or null
   *   workspaceRoot — the current workspace root path, for constructing asset URLs
   *   onSetBanner — callback when user clicks the banner area to change it
   */

  import { getAssetUrl } from '@utils/assetUrls';

  interface Props {
    /** Relative path to the banner image from frontmatter (null if no banner) */
    banner: string | null;
    /** Workspace root path for scoping the asset URL */
    workspaceRoot: string;
    /** Callback when user clicks the banner to set or change it */
    onSetBanner: () => void;
  }

  let { banner, workspaceRoot, onSetBanner }: Props = $props();

  /** Whether the banner image failed to load */
  let imageError = $state(false);

  /** Whether the user is hovering over the banner */
  let hovering = $state(false);

  // Reset imageError when the banner path changes
  $effect(() => {
    // Reading `banner` inside $effect creates a reactive dependency.
    // When banner changes, reset error state so we can try the new image.
    banner;
    imageError = false;
  });

  /** Handle image load error — there is no fallback treatment; simply hide */
  function handleImageError(): void {
    imageError = true;
  }

  /** Whether there is a valid banner to display */
  const hasBanner = $derived(!!banner && !imageError);
</script>

{#if hasBanner}
  <div
    class="note-banner"
    class:note-banner--hovering={hovering}
    role="button"
    tabindex="0"
    aria-label="Click to change or remove banner image"
    onclick={onSetBanner}
    onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSetBanner(); } }}
    onpointerenter={() => { hovering = true; }}
    onpointerleave={() => { hovering = false; }}
  >
    <img
      src={getAssetUrl(banner!, workspaceRoot)}
      alt=""
      class="note-banner__image"
      onerror={handleImageError}
    />

    <!-- Hover overlay with CTA -->
    {#if hovering}
      <div class="note-banner__overlay">
        <span class="note-banner__cta">
          Click to change or remove banner image
        </span>
      </div>
    {/if}
  </div>
{/if}

<style>
  .note-banner {
    width: 100%;
    height: clamp(80px, 14vh, 160px);
    flex-shrink: 0;
    overflow: hidden;
    position: relative;
    cursor: pointer;
  }

  .note-banner:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: -2px;
  }

  .note-banner__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .note-banner__overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--color-banner-overlay);
    transition: background 0.15s ease;
  }

  .note-banner__cta {
    /* Light text against the dark overlay scrim. Not --color-text-inverse:
       in dark themes the "inverse" of dark surface text is itself dark,
       which breaks contrast on the (always-dark) banner scrim. */
    color: var(--color-banner-cta-text);
    font-size: 14px;
    font-weight: 500;
    padding: 6px 14px;
    border-radius: var(--border-radius-md);
    background: var(--color-banner-cta-bg);
    backdrop-filter: blur(4px);
    pointer-events: none;
  }

  .note-banner--hovering .note-banner__cta {
    /* subtle scale on hover-within for tactile feel */
    transform: scale(1.02);
  }
</style>