/**
 * Tests for the filePicker utility.
 *
 * `openFilePicker` creates a DOM `<input type="file">` element and
 * returns selected files via the native OS file picker. Since the browser
 * file dialog cannot be simulated in jsdom, we test the utility's
 * contract: options and the basic DOM structure it creates.
 */
import { describe, it, expect, vi } from 'vitest';
import { openFilePicker } from '@utils/filePicker';

describe('filePicker', () => {
  describe('openFilePicker', () => {
    it('returns a promise', () => {
      const result = openFilePicker();
      expect(result).toBeInstanceOf(Promise);
      // Cancel by dispatching change event with no files
      const fileInput = document.body.querySelector('input[type="file"]:last-child');
      if (fileInput) {
        Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
        fileInput.dispatchEvent(new Event('change'));
      }
    });

    it('creates an input with accept attribute when specified', async () => {
      const pickerPromise = openFilePicker({ accept: 'image/jpeg,image/png' });

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();
      expect(fileInput.accept).toBe('image/jpeg,image/png');

      // Resolve the promise to clean up
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      const files = await pickerPromise;
      expect(files).toEqual([]);
    });

    it('creates an input with multiple attribute when specified', async () => {
      const pickerPromise = openFilePicker({ multiple: true });

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();
      expect(fileInput.multiple).toBe(true);

      // Resolve the promise to clean up
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      await pickerPromise;
    });

    it('creates an input without accept when not specified', async () => {
      const pickerPromise = openFilePicker();

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();
      expect(fileInput.accept).toBe('');

      // Resolve the promise to clean up
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      await pickerPromise;
    });

    it('removes the input element from the DOM after selection', async () => {
      const pickerPromise = openFilePicker({ accept: 'image/*' });

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();

      // Resolve the promise
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      await pickerPromise;

      // The input should have been removed from the DOM
      expect(fileInput.parentElement).toBeNull();
    });
  });
});