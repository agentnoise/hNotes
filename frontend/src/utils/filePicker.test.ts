/**
 * Tests for the filePicker utility.
 *
 * `openFilePicker` creates a DOM `<input type="file">` element and
 * returns selected files via the native OS file picker. Since the browser
 * file dialog cannot be simulated in jsdom, we test the utility's
 * contract: options and the basic DOM structure it creates.
 */
import { describe, it, expect } from 'vitest';
import { openFilePicker, isExternalFileDrag, extractMarkdownFiles, filterMarkdownFiles, readFilesFromDataTransfer } from '@utils/filePicker';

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

    it('resolves with empty array when cancel event fires on input', async () => {
      const pickerPromise = openFilePicker({ accept: 'image/*' });

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();

      // Simulate the cancel event (modern browsers fire this when user dismisses the dialog)
      fileInput.dispatchEvent(new Event('cancel'));

      const files = await pickerPromise;
      expect(files).toEqual([]);

      // The input should have been removed from the DOM
      expect(fileInput.parentElement).toBeNull();
    });

    it('cleans up input element when cancel event fires', async () => {
      const pickerPromise = openFilePicker();

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      // Fire cancel to resolve
      fileInput.dispatchEvent(new Event('cancel'));

      await pickerPromise;

      // Verify cleanup happened — input should be removed from DOM
      expect(fileInput.parentElement).toBeNull();
    });

    it('creates an input with webkitdirectory attribute when directory option is true', async () => {
      const pickerPromise = openFilePicker({ directory: true });

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();
      expect(fileInput.hasAttribute('webkitdirectory')).toBe(true);

      // Resolve the promise to clean up
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      await pickerPromise;
    });

    it('does not set webkitdirectory by default', async () => {
      const pickerPromise = openFilePicker();

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput).not.toBeNull();
      expect(fileInput.hasAttribute('webkitdirectory')).toBe(false);

      // Resolve
      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      await pickerPromise;
    });

    it('combines directory with accept filter', async () => {
      const pickerPromise = openFilePicker({ directory: true, accept: '.md' });

      const fileInput = document.body.querySelector(
        'input[type="file"]:last-child'
      ) as HTMLInputElement;

      expect(fileInput.hasAttribute('webkitdirectory')).toBe(true);
      expect(fileInput.accept).toBe('.md');

      Object.defineProperty(fileInput, 'files', { value: [], configurable: true });
      fileInput.dispatchEvent(new Event('change'));

      await pickerPromise;
    });
  });

  describe('isExternalFileDrag', () => {
    function makeMockDataTransfer(types: string[]): DataTransfer {
      return { types: Object.freeze([...types]) } as unknown as DataTransfer;
    }

    it('returns true when Files type present without text/plain', () => {
      const dt = makeMockDataTransfer(['Files']);
      expect(isExternalFileDrag(dt)).toBe(true);
    });

    it('returns false when text/plain is present (internal drag)', () => {
      const dt = makeMockDataTransfer(['text/plain', 'Files']);
      expect(isExternalFileDrag(dt)).toBe(false);
    });

    it('returns false when only text/plain is present', () => {
      const dt = makeMockDataTransfer(['text/plain']);
      expect(isExternalFileDrag(dt)).toBe(false);
    });

    it('returns false when neither Files nor text/plain', () => {
      const dt = makeMockDataTransfer([]);
      expect(isExternalFileDrag(dt)).toBe(false);
    });
  });

  describe('extractMarkdownFiles', () => {
    function makeMockDataTransferWithFiles(files: File[]): DataTransfer {
      const fileList = {
        length: files.length,
        item: (i: number) => files[i],
        [Symbol.iterator]: () => files[Symbol.iterator](),
      } as unknown as FileList;
      return { files: fileList } as unknown as DataTransfer;
    }

    it('filters to .md files only', () => {
      const md = new File(['c'], 'note.md');
      const png = new File(['i'], 'image.png');
      const dt = makeMockDataTransferWithFiles([md, png]);

      const result = extractMarkdownFiles(dt);

      expect(result).toEqual([md]);
    });

    it('filters to .markdown files too', () => {
      const md = new File(['c'], 'note.markdown');
      const dt = makeMockDataTransferWithFiles([md]);

      const result = extractMarkdownFiles(dt);

      expect(result).toEqual([md]);
    });

    it('returns empty for no markdown files', () => {
      const png = new File(['i'], 'image.png');
      const dt = makeMockDataTransferWithFiles([png]);

      const result = extractMarkdownFiles(dt);

      expect(result).toEqual([]);
    });

    it('returns empty for empty file list', () => {
      const dt = makeMockDataTransferWithFiles([]);

      const result = extractMarkdownFiles(dt);

      expect(result).toEqual([]);
    });

    it('is case-insensitive for extension matching', () => {
      const md = new File(['c'], 'NOTE.MD');
      const dt = makeMockDataTransferWithFiles([md]);

      const result = extractMarkdownFiles(dt);

      expect(result).toEqual([md]);
    });
  });

  describe('filterMarkdownFiles', () => {
    it('filters to .md files only', () => {
      const md = new File(['c'], 'note.md');
      const png = new File(['i'], 'image.png');

      const result = filterMarkdownFiles([md, png]);

      expect(result).toEqual([md]);
    });

    it('includes .markdown files', () => {
      const md = new File(['c'], 'note.markdown');

      const result = filterMarkdownFiles([md]);

      expect(result).toEqual([md]);
    });

    it('returns empty when no markdown files', () => {
      const png = new File(['i'], 'image.png');

      const result = filterMarkdownFiles([png]);

      expect(result).toEqual([]);
    });

    it('is case-insensitive', () => {
      const md = new File(['c'], 'NOTE.MD');

      const result = filterMarkdownFiles([md]);

      expect(result).toEqual([md]);
    });
  });

  describe('readFilesFromDataTransfer', () => {
    it('falls back to files when items is null', async () => {
      const md = new File(['c'], 'note.md');
      const fileList = {
        length: 1,
        item: (i: number) => i === 0 ? md : null,
        [Symbol.iterator]: () => [md][Symbol.iterator](),
      } as unknown as FileList;
      const dt = { items: null, files: fileList } as unknown as DataTransfer;

      const result = await readFilesFromDataTransfer(dt);

      expect(result).toEqual([md]);
    });

    it('falls back to files when items is empty', async () => {
      const md = new File(['c'], 'note.md');
      const fileList = {
        length: 1,
        item: (i: number) => i === 0 ? md : null,
        [Symbol.iterator]: () => [md][Symbol.iterator](),
      } as unknown as FileList;
      const dt = { items: [], files: fileList } as unknown as DataTransfer;

      const result = await readFilesFromDataTransfer(dt);

      expect(result).toEqual([md]);
    });
  });
});