<script lang="ts">
  /** KeyboardHelp — every key of the layout in use on one page. Opened from
   *  the command list. */
  import Modal from '@components/Modal.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import { areKeysShown, showKeys } from '@stores/notebook.svelte';

  const mac = /(Mac|iPhone|iPad)/i.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl';
  const alt = mac ? 'Option' : 'Alt';

  type Group = { name: string; keys: [keys: string[], what: string][] };

  const CLASSIC: Group[] = [
    {
      name: 'Anywhere',
      keys: [
        [['Ctrl', '`'], 'To the file tree, and back'],
        [[mod, '\\'], 'Show or hide the sidebar'],
        [[mod, 'O'], 'Go to a note by name'],
        [[mod, 'K'], 'Search in notes'],
        [[mod, '/'], 'All commands'],
      ],
    },
    {
      name: 'In the file tree',
      keys: [
        [['↑', '↓'], 'Line by line, also through the headings'],
        [['Shift', '↓'], 'Past the headings'],
        [['Home', 'End'], 'First and last line'],
        [['→', '←'], 'Unfold and fold, or go up a folder'],
        [['A–Z'], 'To the next name with that letter'],
        [['Enter'], 'Open it, or go to that heading'],
        [['Space'], 'Open it and stay in the tree'],
        [['Delete'], 'Move it to the trash'],
        [['Esc'], 'Back to the note'],
      ],
    },
  ];

  const NOTEBOOK: Group[] = [
    {
      name: 'Anywhere',
      keys: [
        [['Ctrl', '`'], 'To the folder on the left page, and back'],
        [[mod, '\\'], 'Contents'],
        [[mod, 'O'], 'Go to a note by name'],
        [[mod, 'K'], 'Search in notes'],
        [[mod, '/'], 'All commands'],
        [['Esc'], 'Back to the page'],
      ],
    },
    {
      name: 'In a list',
      keys: [
        [['↑', '↓'], 'Line by line, also through the headings'],
        [['Shift', '↓'], 'Past the headings'],
        [['Home', 'End'], 'First and last line'],
        [['→', '←'], 'Unfold and fold, or go up a folder'],
        [['A–Z'], 'To the next name with that letter'],
        [['Enter'], 'Open it, or go to that heading'],
        [['Space'], 'Open it and stay in the list'],
        [['Delete'], 'Move it to the trash'],
      ],
    },
  ];

  const WRITING: Group[] = [
    {
      name: 'While you write',
      keys: [
        [['/'], 'Insert something'],
        [[mod, 'B'], 'Bold'],
        [[mod, 'I'], 'Italic'],
        [[mod, 'U'], 'Underline'],
        [[mod, 'E'], 'Code'],
        [[mod, 'Shift', 'H'], 'Highlight'],
        [[mod, 'Shift', 'S'], 'Strike through'],
        [[mod, alt, '1–3'], 'Heading'],
        [[mod, alt, '0'], 'Plain text'],
        [[mod, 'Shift', '8'], 'List'],
        [[mod, 'Shift', '7'], 'Numbered list'],
        [[mod, 'Shift', '9'], 'Checklist'],
        [[mod, 'Z'], 'Undo'],
      ],
    },
  ];

  const groups = $derived([...(isNotebookLayout() ? NOTEBOOK : CLASSIC), ...WRITING]);
</script>

<Modal isOpen={areKeysShown()} onClose={() => showKeys(false)} titleId="keys-title" dialogClass="keys-help">
  <h3 id="keys-title" class="modal-title">Keyboard shortcuts</h3>
  <div class="groups">
    {#each groups as group (group.name)}
      <section>
        <h4>{group.name}</h4>
        <dl>
          {#each group.keys as [keys, what] (what)}
            <div>
              <dt>{#each keys as key (key)}<kbd>{key}</kbd>{/each}</dt>
              <dd>{what}</dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
  </div>
  <div class="modal-actions"><button type="button" class="btn-confirm" onclick={() => showKeys(false)}>Close</button></div>
</Modal>

<style>
  :global(.modal-dialog.keys-help) {
    box-sizing: border-box;
    width: min(860px, calc(100vw - 32px));
    max-width: none;
    max-height: calc(100dvh - 32px);
    overflow: auto;
  }

  .groups {
    columns: 2 340px;
    column-gap: 40px;
  }

  section {
    margin-bottom: 18px;
  }
  /* The last one goes in the second column, whole. */
  section {
    break-inside: avoid;
  }

  h4 {
    margin: 0 0 4px;
    font-size: 16px;
    font-weight: 700;
    color: var(--color-text-heading);
  }

  dl {
    margin: 0;
  }
  dl div {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 30px;
  }
  dt {
    flex: 0 0 150px;
    display: flex;
    gap: 4px;
  }
  dd {
    margin: 0;
    font-size: 16px;
    line-height: 1.25;
    color: var(--color-text-primary);
  }

  kbd {
    min-width: 12px;
    padding: 2px 7px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 4px;
    font-family: var(--font-ui);
    font-size: 14px;
    text-align: center;
    color: var(--color-text-primary);
  }
</style>
