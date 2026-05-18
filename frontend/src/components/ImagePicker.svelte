<script lang="ts">
  /**
   * ImagePicker — thin wrapper around AssetPickerModal for inserting
   * in-note images. Delegates all modal logic to AssetPickerModal.
   *
   * Opened from the `/image` slash command and the editor toolbar button.
   * The TipTap editor instance is passed as a prop (not held in a store)
   * because it is recreated on every note switch.
   */
  import type { Editor } from '@tiptap/core';
  import AssetPickerModal from './AssetPickerModal.svelte';
  import { closeImagePicker, insertImage } from '@stores/imagePicker.svelte';

  interface Props {
    isOpen: boolean;
    editor: Editor | null;
    workspaceRoot: string;
  }
  let { isOpen, editor, workspaceRoot }: Props = $props();

  function handleSubmit(path: string, caption?: string): void {
    if (!editor) return;
    insertImage(editor, path, caption ?? '');
  }
</script>

<AssetPickerModal
  {isOpen}
  onClose={closeImagePicker}
  title="Insert image"
  description="Upload a new image or pick one already in this workspace. Supported: JPEG, PNG, GIF, WebP, SVG."
  {workspaceRoot}
  defaultTab="upload"
  showPathInput={false}
  showCaption={true}
  showPreviewStatus={false}
  previewObjectFit="contain"
  submitLabel="Insert"
  showRemove={false}
  autoUploadSubmit={false}
  onSubmit={handleSubmit}
/>