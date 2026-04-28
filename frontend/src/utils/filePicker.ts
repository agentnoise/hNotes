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

    let settled = false;

    const cleanup = () => {
      if (!settled) {
        settled = true;
        input.remove();
      }
    };

    input.addEventListener('change', () => {
      cleanup();
      const files = input.files ? Array.from(input.files) : [];
      resolve(files);
    });

    // Handle cancel — the change event doesn't fire when the user cancels,
    // but the input loses focus. We use a small delay to detect cancel.
    // When the dialog is closed without selection, the change event fires
    // with empty files. On some browsers, we need to listen for the
    // window focus event as a fallback cancel signal.
    const onCancel = () => {
      // Give the change event a chance to fire first
      setTimeout(() => {
        if (!settled) {
          cleanup();
          resolve([]);
        }
      }, 300);
    };

    // The cancel detection: when the file dialog closes, the window
    // regains focus. If no change event fired, the user cancelled.
    window.addEventListener('focus', onCancel, { once: true });

    // Must append to DOM for the dialog to open in some browsers
    document.body.appendChild(input);
    input.click();
  });
}