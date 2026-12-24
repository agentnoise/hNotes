<script lang="ts">
  /**
   * BannerImagePicker — thin wrapper around AssetPickerModal for setting
   * or changing banner images. Delegates all modal logic to AssetPickerModal.
   *
   * Gains Browse tab and paste/drop support from the unification.
   */
  import AssetPickerModal from './AssetPickerModal.svelte';

  interface Props {
    isOpen: boolean;
    currentBanner: string | null;
    workspaceRoot: string;
    onSubmit: (value: string) => void;
    onRemove?: () => void;
    onCancel: () => void;
  }
  let { isOpen, currentBanner, workspaceRoot, onSubmit, onRemove, onCancel }: Props = $props();
</script>

<AssetPickerModal
  {isOpen}
  onClose={onCancel}
  title={currentBanner ? 'Change banner image' : 'Set banner image'}
  description="Upload an image, browse the images in this workspace, or choose an artwork. You can also paste or drop an image. Supported: JPEG, PNG, GIF, WebP, SVG."
  {workspaceRoot}
  defaultTab="upload"
  showArtwork={true}
  showPathInput={true}
  pathPlaceholder=".assets/images/banner.jpg"
  initialPath={currentBanner ?? ''}
  showCaption={false}
  showPreviewStatus={true}
  previewObjectFit="cover"
  submitLabel={currentBanner ? 'Change' : 'Set'}
  showRemove={!!onRemove && !!currentBanner}
  removeLabel="Remove banner"
  autoUploadSubmit={true}
  onSubmit={(path: string) => onSubmit(path)}
  onRemove={onRemove}
/>