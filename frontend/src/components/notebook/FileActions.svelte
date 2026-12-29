<script lang="ts">
  /**
   * FileActions — renaming a file or folder, and moving one to the trash: the
   * questions for both, and the Delete key. Also what a folder's tab or line
   * opens: its menu, and the choice of its color, icon and picture.
   */
  import { onMount, tick } from 'svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import Modal from '@components/Modal.svelte';
  import FolderLookPanel from '@components/notebook/FolderLookPanel.svelte';
  import type { PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import MenuList from '@components/notebook/MenuList.svelte';
  import { askTrash, closeFileQuestion, closeFolderPopup, fileMenu, getFileQuestion, getFolderPopup, type FolderPopup } from '@stores/fileActions.svelte';
  import { deleteNode, getError, renameItem } from '@stores/fileTree.svelte';
  import { getActiveTab, openTab } from '@stores/tabs.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { restoreItem } from '@stores/trash.svelte';
  import { kindNoun, pageName } from '@utils/notebookPages';

  interface Props {
    /** The open note, for the Delete key; null when it is another kind of page. */
    note: string | null;
    /** Called before the open page goes, to turn to its folder instead of to
     *  whichever other page happens to be open. `inList` when the highlight is
     *  to stay in the list. */
    onLeave: (gone: string, inList: boolean) => Promise<void>;
    /** The folders with a tab: a tab's menu moves it among these. */
    tabs: string[];
  }
  let { note, onLeave, tabs }: Props = $props();

  const popup = $derived(getFolderPopup());
  const tabMenu = ({ folder, anchor }: FolderPopup): PageMenuItem[] => fileMenu(folder, true, () => anchor, tabs);
  const question = $derived(getFileQuestion());
  const nameOf = (path: string, folder: boolean): string => (folder ? (path.split('/').pop() ?? path) : pageName(path));
  const name = $derived(question ? nameOf(question.path, question.folder) : '');

  const kind = $derived(question?.folder ? 'folder' : kindNoun(question?.path ?? ''));

  let value = $state('');
  let input: HTMLInputElement | null = $state(null);
  // Asked from a menu, there is no highlight to move.
  $effect(() => {
    if (!question) after = null;
  });
  $effect(() => {
    if (question?.ask !== 'rename') return;
    value = name;
    void tick().then(() => input?.select());
  });

  async function rename(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!question) return;
    const { path, folder } = question;
    const next = value.trim();
    closeFileQuestion();
    if (!next || next === nameOf(path, folder)) return;
    const open = getActiveTab() === path;
    const moved = await renameItem(path, folder, next);
    if (!moved) showToast(getError() ?? 'Could not rename it.');
    else if (open) openTab(moved);
  }

  /** Where the highlight goes when the line it is on goes to the trash. */
  let after: { path: string; list: string } | null = null;

  function lineAfter(row: HTMLElement): typeof after {
    const list = ['.folder-page', '.journal-page', '.contents'].find((sel) => row.closest(sel));
    if (!list) return null;
    const gone = row.dataset.file!;
    const paths = [...row.closest(list)!.querySelectorAll<HTMLElement>('[data-file]')].map((r) => r.dataset.file!);
    const rest = (all: string[]): string | undefined => all.find((p) => p !== gone && !p.startsWith(`${gone}/`));
    const at = paths.lastIndexOf(gone);
    const path = rest(paths.slice(at + 1)) ?? rest(paths.slice(0, at).reverse());
    return path ? { path, list } : null;
  }

  async function trash(): Promise<void> {
    if (!question) return;
    const { path } = question;
    const gone = name;
    const next = after; // closing the question clears it
    closeFileQuestion();
    const open = getActiveTab();
    if (open === path || open?.startsWith(`${path}/`)) await onLeave(path, next !== null);
    const id = await deleteNode(path);
    if (next && id) {
      await tick();
      const row = document.querySelector<HTMLElement>(`${next.list} [data-file="${CSS.escape(next.path)}"]`);
      (row?.matches('button') ? row : row?.querySelector<HTMLElement>('button'))?.focus();
    }
    if (id) showToast(`${gone} moved to the trash.`, async () => { await restoreItem(id); });
    else showToast(getError() ?? 'Could not move it to the trash.');
  }

  onMount(() => {
    function onKeydown(e: KeyboardEvent): void {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.defaultPrevented || e.repeat) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const at = document.activeElement;
      if (at?.closest('input, textarea, select, [contenteditable="true"], [role="menu"]')) return;
      // The tree under "All files" has its own.
      if (document.querySelector('.modal-overlay, .click-overlay, [role="dialog"], .all-files')) return;
      const row = at?.closest<HTMLElement>('[data-file]');
      // On the edge the key is for folders, not for the page beside it.
      const path = row?.dataset.file ?? (at?.closest('.nb-tabs') ? null : note);
      if (!path) return;
      e.preventDefault();
      askTrash(path, row?.dataset.kind === 'folder');
      after = row ? lineAfter(row) : null;
    }
    window.addEventListener('keydown', onKeydown);
    return () => {
      window.removeEventListener('keydown', onKeydown);
      closeFileQuestion();
      closeFolderPopup();
    };
  });
</script>

{#if popup?.show === 'menu'}
  {#key popup}
    <MenuList
      label="More for {nameOf(popup.folder, true)}"
      items={tabMenu(popup)}
      anchor={popup.anchor}
      onClose={closeFolderPopup}
    />
  {/key}
{:else if popup}
  {#key popup}<FolderLookPanel folder={popup.folder} name={nameOf(popup.folder, true)} anchor={popup.anchor} onClose={closeFolderPopup} />{/key}
{/if}

<ConfirmModal
  isOpen={question?.ask === 'trash'}
  title={`Move this ${kind} to the trash?`}
  message={question?.folder ? `“${name}” goes to the trash with everything in it. You can restore it from there.` : `“${name}” goes to the trash. You can restore it from there.`}
  confirmLabel="Move to trash"
  destructive
  onConfirm={() => void trash()}
  onCancel={closeFileQuestion}
/>

<Modal isOpen={question?.ask === 'rename'} onClose={closeFileQuestion} titleId="rename-title">
  <form onsubmit={rename}>
    <h3 id="rename-title" class="modal-title">Rename {kind}</h3>
    <div class="modal-input-wrapper">
      <input bind:this={input} bind:value class="modal-input" type="text" aria-labelledby="rename-title" />
    </div>
    <div class="modal-actions">
      <button type="button" class="btn-cancel" onclick={closeFileQuestion}>Cancel</button>
      <button type="submit" class="btn-confirm" disabled={!value.trim()}>Rename</button>
    </div>
  </form>
</Modal>
