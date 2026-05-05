/**
 * File picker utility — opens the native OS file picker via a hidden
 * `<input type="file">` element and returns the selected files.
 *
 * Uses a promise-based API so callers can `await` the user's selection.
 * The hidden input is created on demand and removed after selection,
 * so there are no lingering DOM elements.
 */

/** Options for the file picker. */
export interface FilePickerOptions {
  /** MIME types or extensions accepted by the file picker.
   *  Maps to the HTML `accept` attribute.
   *  Example: "image/*" or ".jpg,.jpeg,.png,.gif,.webp,.svg" */
  accept?: string;
  /** Whether multiple files can be selected. Default: false. */
  multiple?: boolean;
  /** Whether to allow directory selection (sets webkitdirectory attribute).
   *  When true, the picker opens a directory chooser instead of a file chooser.
   *  All files within the selected directory are returned with their
   *  `webkitRelativePath` set to preserve directory structure. */
  directory?: boolean;
}

/** Open the native OS file picker and return the selected files.
 *  Returns an empty array if the user cancels the dialog.
 *  Rejects only on unexpected errors (not on user cancellation). */
export function openFilePicker(options: FilePickerOptions = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.style.display = 'none';

    if (options.accept) {
      input.accept = options.accept;
    }
    if (options.multiple) {
      input.multiple = true;
    }
    if (options.directory) {
      input.setAttribute('webkitdirectory', '');
    }

    let settled = false;

    const cleanup = () => {
      if (!settled) {
        settled = true;
        input.remove();
        window.removeEventListener('focus', onFocus);
      }
    };

    input.addEventListener('change', () => {
      cleanup();
      const files = input.files ? Array.from(input.files) : [];
      resolve(files);
    });

    const onCancel = () => {
      if (!settled) {
        cleanup();
        resolve([]);
      }
    };

    input.addEventListener('cancel', onCancel, { once: true });

    const onFocus = () => {
      setTimeout(onCancel, 50);
    };
    window.addEventListener('focus', onFocus, { once: true });

    document.body.appendChild(input);
    input.click();
  });
}