<script lang="ts">
  /**
   * NoteBanner — displays a banner image header above the note editor.
   * When a note has a `banner` field in its YAML frontmatter, this component
   * renders the image at the top of the note view. Notes without a banner
   * show a subtle default treatment using a CSS gradient.
   *
   * Clicking the banner triggers onSetBanner so the parent can show a prompt
   * to set or change the banner image path.
   *
   * Props:
   *   banner — the relative path to the banner image (from frontmatter), or null
   *   workspaceRoot — the current workspace root path, for constructing asset URLs
   *   onSetBanner — callback when user clicks the banner area to set/change it
   */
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

  /** Construct the full asset URL for the banner image.
   *  The path is appended directly (not encodeURIComponent) because it
   *  contains slashes that must remain as URL path separators. */
  function getAssetUrl(bannerPath: string, root: string): string {
    if (root) {
      return `/api/v1/assets/${bannerPath}?root=${encodeURIComponent(root)}`;
    }
    return `/api/v1/assets/${bannerPath}`;
  }

  /** Handle image load error — fall back to default treatment */
  function handleImageError(): void {
    imageError = true;
  }

  /** Whether we're showing the default gradient (no image or image errored) */
  const showDefault = $derived(!banner || imageError);
</script>

<div
  class="note-banner {showDefault ? 'note-banner--default' : ''}"
  class:note-banner--hovering={hovering}
  role="button"
  tabindex="0"
  aria-label={showDefault ? 'Click to set banner image' : 'Click to change banner image'}
  onclick={onSetBanner}
  onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSetBanner(); } }}
  onpointerenter={() => { hovering = true; }}
  onpointerleave={() => { hovering = false; }}
>
  {#if banner && !imageError}
    <img
      src={getAssetUrl(banner, workspaceRoot)}
      alt=""
      class="note-banner__image"
      onerror={handleImageError}
    />
  {/if}

  <!-- Hover overlay with CTA -->
  {#if hovering}
    <div class="note-banner__overlay">
      <span class="note-banner__cta">
        {showDefault ? 'Click to set banner image' : 'Click to change or remove banner image'}
      </span>
    </div>
  {/if}
</div>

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
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: -2px;
  }

  .note-banner__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .note-banner--default {
    background: var(--color-banner-default, linear-gradient(135deg, rgba(99, 102, 241, 0.08) 0%, rgba(139, 92, 246, 0.04) 100%));
  }

  .note-banner__overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.35);
    transition: background 0.15s ease;
  }

  .note-banner__cta {
    color: var(--color-text-inverse, #ffffff);
    font-size: 14px;
    font-weight: 500;
    padding: 6px 14px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.4);
    backdrop-filter: blur(4px);
    pointer-events: none;
  }

  .note-banner--hovering .note-banner__cta {
    /* subtle scale on hover-within for tactile feel */
    transform: scale(1.02);
  }
</style>