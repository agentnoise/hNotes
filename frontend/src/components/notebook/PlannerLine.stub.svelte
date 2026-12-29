<script lang="ts">
  /** Stands in for PlannerLine in tests: its name and what is said about it. */
  let { name, about = '' }: { name: string; about?: string } = $props();
</script>

<span>{name} {about}</span>
