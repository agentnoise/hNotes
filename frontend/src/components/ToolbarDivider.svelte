<script lang="ts">
  /**
   * ToolbarDivider — 1px × 18px vertical separator with 9px side margins
   * (Almanac §5 `.evr`). Expresses toolbar groups without labels.
   */
</script>

<span class="divider" role="separator" aria-hidden="true"></span>

<style>
  .divider {
    display: inline-block;
    width: 1px;
    height: 18px;
    background: var(--color-border-primary);
    margin: 0 9px;
    flex-shrink: 0;
  }
</style>
