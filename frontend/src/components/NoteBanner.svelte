<script lang="ts">
  /**
   * NoteBanner — displays a banner image header above the note editor.
   * When a note has a `banner` field in its YAML frontmatter, this component
   * renders the image at the top of the note view. Notes without a banner
   * show a subtle default treatment using a CSS gradient.
   *
   * Props:
   *   banner — the relative path to the banner image (from frontmatter), or null
   *   workspaceRoot — the current workspace root path, for constructing asset URLs
   */
  interface Props {
    /** Relative path to the banner image from frontmatter (null if no banner) */
    banner: string | null;
    /** Workspace root path for scoping the asset URL */
    workspaceRoot: string;
  }

  let { banner, workspaceRoot }: Props = $props();

  /** Whether the banner image failed to load */
  let imageError = $state(false);

  // Reset imageError when the banner path changes
  $effect(() => {
    // Reading `banner` inside $effect creates a reactive dependency.
    // When banner changes, reset error state so we can try the new image.
    banner;
    imageError = false;
  });

  /** Construct the full asset URL for the banner image */
  function getAssetUrl(bannerPath: string, root: string): string {
    const encoded = encodeURIComponent(bannerPath);
    if (root) {
      return `/api/v1/assets/${encoded}?root=${encodeURIComponent(root)}`;
    }
    return `/api/v1/assets/${encoded}`;
  }

  /** Handle image load error — fall back to default treatment */
  function handleImageError(): void {
    imageError = true;
  }
</script>

{#if banner && !imageError}
  <!-- Banner image -->
  <div class="note-banner" role="img" aria-label="Note banner image">
    <img
      src={getAssetUrl(banner, workspaceRoot)}
      alt=""
      class="note-banner__image"
      onerror={handleImageError}
    />
  </div>
{:else}
  <!-- Default header treatment (gradient) -->
  <div class="note-banner note-banner--default" aria-hidden="true">
    <!-- TODO: drag-drop image upload -->
  </div>
{/if}

<style>
  .note-banner {
    width: 100%;
    height: clamp(80px, 14vh, 160px);
    flex-shrink: 0;
    overflow: hidden;
    position: relative;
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
</style>