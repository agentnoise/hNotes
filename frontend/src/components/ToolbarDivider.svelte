<script lang="ts">
  /**
   * ToolbarDivider — 1px × 20px vertical separator with 7px side margins.
   * Express toolbar groups with this instead of the old ALL-CAPS labels.
   */
</script>

<span class="divider" role="separator" aria-hidden="true"></span>

<style>
  .divider {
    display: inline-block;
    width: 1px;
    height: 20px;
    background: var(--color-border-primary);
    margin: 0 7px;
    flex-shrink: 0;
  }
</style>
