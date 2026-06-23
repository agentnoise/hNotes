/**
 * A global revision counter bumped whenever notes change (save / create /
 * delete / rename). §60 notequery embeds read it to re-run live as the vault
 * changes, mirroring how dbquery embeds watch a per-database revision.
 */
let revision = $state(0);

/** Current notes revision — read inside a `$derived`/`$effect` to react. */
export function getNotesRevision(): number {
  return revision;
}

/** Signal that the note set or a note's content changed. */
export function bumpNotesRevision(): void {
  revision += 1;
}

/** Reset (test isolation). */
export function resetStore(): void {
  revision = 0;
}
