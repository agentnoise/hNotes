<script lang="ts">
  /**
   * PageIcon — what a page is, at a glance: a note, table, PDF, handwriting
   * or whiteboard. A folder has its own icon and color.
   */
  import FolderGlyph from '@components/notebook/FolderGlyph.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { tabKind } from '@stores/tabs.svelte';
  import { folderColor, folderOfTab } from '@utils/notebookPages';
  import BookOpen from 'lucide-svelte/icons/book-open';
  import File from 'lucide-svelte/icons/file';
  import FileText from 'lucide-svelte/icons/file-text';
  import PenLine from 'lucide-svelte/icons/pen-line';
  import Presentation from 'lucide-svelte/icons/presentation';
  import Table2 from 'lucide-svelte/icons/table-2';

  const KIND_ICONS: Partial<Record<ReturnType<typeof tabKind>, typeof File>> = {
    note: FileText,
    database: Table2,
    pdf: BookOpen,
    writtenNote: PenLine,
    whiteboard: Presentation,
  };

  interface Props {
    path: string;
    /** The path is a folder's. */
    folder?: boolean;
    /** Give a page the color of its folder: for lists from several folders. */
    colored?: boolean;
  }
  let { path, folder = false, colored = false }: Props = $props();

  const Icon = $derived(KIND_ICONS[tabKind(path)] ?? File);
  const color = $derived(
    folder || colored ? `var(--nb-tab-${folderColor(getTree(), folder ? path : folderOfTab(path))})` : undefined,
  );
</script>

<span class="page-icon" style:color>
  {#if folder}
    <FolderGlyph folder={path} filled />
  {:else}
    <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
  {/if}
</span>

<style>
  .page-icon {
    flex: none;
    display: flex;
    color: var(--color-text-secondary);
  }
</style>
