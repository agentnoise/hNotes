<script lang="ts">
  /** FolderGlyph — a folder's icon, in the color of the text around it. */
  import { iconGlyphComponents } from '@constants/iconGlyphComponents';
  import { getTree } from '@stores/fileTree.svelte';
  import { folderGlyph } from '@utils/notebookPages';

  interface Props {
    folder: string;
    size?: number;
    /** Fill a plain folder, so it stands out among pages. */
    filled?: boolean;
  }
  let { folder, size = 18, filled = false }: Props = $props();

  const glyph = $derived(folderGlyph(getTree(), folder));
  const Glyph = $derived(iconGlyphComponents[glyph]);
</script>

<Glyph {size} strokeWidth={2} fill={filled && glyph === 'folder' ? 'currentColor' : 'none'} aria-hidden="true" />
