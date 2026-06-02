<script lang="ts">
  /**
   * AuthOverlay — renders the LockScreen or PincodeSetup as a full-page
   * overlay based on the auth store's pincode/authenticated state.
   *
   * Extracted from App.svelte in §49. The conditions for which overlay
   * to show never overlap:
   *   - pincodeSet === false  → first-run setup
   *   - pincodeSet === true && !authenticated → lock screen
   *   - pincodeSet === true && authenticated → no overlay
   */
  import {
    isLoading as isAuthLoading,
    getPincodeSet,
    getAuthenticated,
  } from '@stores/auth.svelte';
  import LockScreen from '@components/LockScreen.svelte';
  import PincodeSetup from '@components/PincodeSetup.svelte';
</script>

{#if !isAuthLoading() && getPincodeSet() === false}
  <PincodeSetup />
{:else if !isAuthLoading() && getPincodeSet() === true && !getAuthenticated()}
  <LockScreen />
{/if}
