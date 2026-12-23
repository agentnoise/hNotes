<script lang="ts">
  /**
   * RowText — a text field of a row, as tall as its text. Saves a moment after
   * the last key, and at once when it is left or taken away.
   */
  import { onDestroy } from 'svelte';

  interface Props {
    id: string;
    value: string;
    onSave: (text: string) => void;
  }
  let { id, value, onSave }: Props = $props();

  const PAUSE_MS = 700;

  /** What is being typed; null while the field just shows the value. */
  let draft = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The save for this row, kept from the first key: by the time the field
   *  goes away, `onSave` may be the next row's. */
  let save: ((text: string) => void) | null = null;

  const lines = $derived((draft ?? value).split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 40)), 0));

  function onInput(e: Event): void {
    draft = (e.currentTarget as HTMLTextAreaElement).value;
    save ??= onSave;
    clearTimeout(timer);
    timer = setTimeout(flush, PAUSE_MS);
  }

  function flush(): void {
    clearTimeout(timer);
    if (save && draft !== null) save(draft);
    save = null;
  }

  onDestroy(flush);
</script>

<textarea
  {id}
  class="row-text"
  rows={Math.min(lines, 14)}
  value={draft ?? value}
  oninput={onInput}
  onblur={() => {
    flush();
    draft = null;
  }}
></textarea>

<style>
  .row-text {
    box-sizing: border-box;
    display: block;
    width: 100%;
    margin: -6px 0;
    padding: 5px 9px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 16px;
    line-height: 1.4;
    resize: vertical;
    field-sizing: content;
  }

  .row-text:focus {
    outline: none;
    border-color: var(--color-border-focus);
  }
</style>
