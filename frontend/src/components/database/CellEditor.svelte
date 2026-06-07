<script lang="ts">
  /**
   * CellEditor — dispatch component that picks the right per-type cell
   * editor for a database column. Replaces the 8-way `if column.type ===
   * 'text' { <CellEditorText .../> } else if ...` ladder that was
   * duplicated across DatabaseTableView, KanbanCard, and DbQueryEmbed.
   *
   * Adding a new column type now requires one branch in this file plus
   * a new editor component — not three parallel edits across the three
   * dispatch sites. Same for fixing a per-editor prop name.
   *
   * Unknown future column types fall back to `CellEditorText`. The
   * previous dispatch sites did the same; DbQueryEmbed used to fall
   * back to a read-only span for that case, but the difference only
   * surfaces when the backend ships a new column type before the
   * frontend is updated — `CellEditorText` is a strictly safer
   * default since the data is editable.
   *
   * The caller is responsible for deciding whether to render this at
   * all. DbQueryEmbed, for instance, only mounts CellEditor when the
   * query result is `editable` AND the column resolves to a real
   * `col_id` — read-only rows still render as `renderReadOnly(value)`
   * at the call site, not here.
   */
  import type { ColumnDef } from '@app-types/index';

  import CellEditorText from './CellEditorText.svelte';
  import CellEditorNumber from './CellEditorNumber.svelte';
  import CellEditorSelect from './CellEditorSelect.svelte';
  import CellEditorMultiSelect from './CellEditorMultiSelect.svelte';
  import CellEditorDate from './CellEditorDate.svelte';
  import CellEditorCheckbox from './CellEditorCheckbox.svelte';
  import CellEditorUrl from './CellEditorUrl.svelte';
  import CellEditorNoteLink from './CellEditorNoteLink.svelte';

  interface Props {
    value: unknown;
    column: ColumnDef;
    /** Generic save callback. Each underlying editor narrows the value
     *  type for its inputs (`string`/`number`/`boolean`/`string[]`),
     *  but TypeScript's contravariant parameter handling makes
     *  `(v: unknown) => void` assignable to each editor's typed prop. */
    onSave: (value: unknown) => void;
  }

  let { value, column, onSave }: Props = $props();
</script>

{#if column.type === 'text'}
  <CellEditorText {value} {column} {onSave} />
{:else if column.type === 'number'}
  <CellEditorNumber {value} {column} {onSave} />
{:else if column.type === 'select'}
  <CellEditorSelect {value} {column} {onSave} />
{:else if column.type === 'multi_select'}
  <CellEditorMultiSelect {value} {column} {onSave} />
{:else if column.type === 'date'}
  <CellEditorDate {value} {column} {onSave} />
{:else if column.type === 'checkbox'}
  <CellEditorCheckbox {value} {column} {onSave} />
{:else if column.type === 'url'}
  <CellEditorUrl {value} {column} {onSave} />
{:else if column.type === 'note_link'}
  <CellEditorNoteLink {value} {column} {onSave} />
{:else}
  <!-- Fallback for any future column type — never trips today but
       keeps the table renderable if a new type lands in the schema
       before this dispatcher gets updated. -->
  <CellEditorText {value} {column} {onSave} />
{/if}
