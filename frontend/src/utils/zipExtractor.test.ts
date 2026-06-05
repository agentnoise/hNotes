/**
 * Tests for ZIP extractor utility.
 *
 * Uses fflate's zipSync to create in-memory ZIP buffers for testing,
 * then verifies zipExtractor's extraction, filtering, and error handling.
 */
import { describe, it, expect } from 'vitest';
import { zipSync } from 'fflate';
import {
  extractMarkdownFiles,
  extractAllFiles,
  listZipEntries,
  isUnsafeImportPath,
} from '@utils/zipExtractor';

/** Helper: encode a string to Uint8Array (works reliably in jsdom with fflate). */
function enc(str: string): Uint8Array {
  return new Uint8Array(Array.from(new TextEncoder().encode(str)));
}

/** Helper: create a ZIP buffer from a record of path → string content. */
function makeZip(files: Record<string, string>): ArrayBuffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) {
    entries[path] = enc(content);
  }
  const zipped = zipSync(entries);
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('zipExtractor', () => {
  describe('extractMarkdownFiles', () => {
    it('extracts only .md files from a mixed ZIP', () => {
      const zip = makeZip({
        'notes/hello.md': '# Hello',
        'notes/image.png': 'fake-png-data',
        'notes/readme.txt': 'Plain text',
        'notes/sub/deep.md': '# Deep note',
      });

      const files = extractMarkdownFiles(zip);

      const names = files.map((f) => f.name);
      expect(names).toContain('notes/hello.md');
      expect(names).toContain('notes/sub/deep.md');
      expect(names).not.toContain('notes/image.png');
      expect(names).not.toContain('notes/readme.txt');
      expect(files).toHaveLength(2);
    });

    it('includes .markdown files', () => {
      const zip = makeZip({
        'doc.markdown': '# Markdown extension',
      });

      const files = extractMarkdownFiles(zip);
      expect(files).toHaveLength(1);
      expect(files[0].name).toBe('doc.markdown');
    });

    it('skips dot-prefixed directories like .obsidian', () => {
      const zip = makeZip({
        '.obsidian/app.json': '{}',
        '.obsidian/workspace.json': '{}',
        'notes/real.md': '# Real note',
      });

      const files = extractMarkdownFiles(zip);
      expect(files).toHaveLength(1);
      expect(files[0].name).toBe('notes/real.md');
    });

    it('skips dot-prefixed files', () => {
      const zip = makeZip({
        '.hidden.md': '# Hidden',
        'visible.md': '# Visible',
      });

      const files = extractMarkdownFiles(zip);
      expect(files).toHaveLength(1);
      expect(files[0].name).toBe('visible.md');
    });

    it('preserves file content as File objects', () => {
      const zip = makeZip({
        'greeting.md': '# Hello, World!',
      });

      const files = extractMarkdownFiles(zip);
      expect(files).toHaveLength(1);

      // jsdom doesn't support File.text(), so verify size matches the original content
      const originalSize = new TextEncoder().encode('# Hello, World!').length;
      expect(files[0].size).toBe(originalSize);
    });

    it('sets correct MIME type for markdown files', () => {
      const zip = makeZip({
        'note.md': '# Note',
      });

      const files = extractMarkdownFiles(zip);
      expect(files[0].type).toBe('text/markdown');
    });

    it('returns empty array for ZIP with no markdown files', () => {
      const zip = makeZip({
        'image.png': 'png-data',
        'data.json': '{}',
      });

      const files = extractMarkdownFiles(zip);
      expect(files).toHaveLength(0);
    });

    it('returns empty array for empty ZIP', () => {
      // Create a minimal valid ZIP with no files — just an empty archive
      const zip = zipSync({});
      const files = extractMarkdownFiles(zip.buffer as ArrayBuffer);
      expect(files).toHaveLength(0);
    });
  });

  describe('extractAllFiles', () => {
    it('extracts all non-dot-prefixed files', () => {
      const zip = makeZip({
        'notes/note.md': '# Note',
        'assets/logo.png': 'png-data',
        '.git/config': 'gitignored',
        'notes/sub/.hidden.md': 'hidden',
      });

      const files = extractAllFiles(zip);
      const names = files.map((f) => f.name);

      expect(names).toContain('notes/note.md');
      expect(names).toContain('assets/logo.png');
      expect(names).not.toContain('.git/config');
      expect(names).not.toContain('notes/sub/.hidden.md');
      expect(files).toHaveLength(2);
    });

    it('sets correct MIME types for different extensions', () => {
      const zip = makeZip({
        'note.md': 'md',
        'image.png': 'png',
        'photo.jpg': 'jpg',
        'data.json': '{}',
        'readme.txt': 'text',
      });

      const files = extractAllFiles(zip);
      const byName = Object.fromEntries(files.map((f) => [f.name, f.type]));

      expect(byName['note.md']).toBe('text/markdown');
      expect(byName['image.png']).toBe('image/png');
      expect(byName['photo.jpg']).toBe('image/jpeg');
      expect(byName['data.json']).toBe('application/json');
      expect(byName['readme.txt']).toBe('text/plain');
    });

    it('defaults to application/octet-stream for unknown extensions', () => {
      const zip = makeZip({
        'file.xyz': 'unknown',
      });

      const files = extractAllFiles(zip);
      expect(files[0].type).toBe('application/octet-stream');
    });
  });

  describe('listZipEntries', () => {
    it('lists all file entries (no directories)', () => {
      const zip = makeZip({
        'a.md': 'A',
        'b/c.md': 'C',
      });

      const entries = listZipEntries(zip);
      // Should contain at least the file entries
      expect(entries).toContain('a.md');
      expect(entries).toContain('b/c.md');
    });

    it('excludes directory entries (paths ending with /)', () => {
      const zip = makeZip({
        'notes/hello.md': '# Hello',
      });

      const entries = listZipEntries(zip);
      // No entry should end with /
      for (const entry of entries) {
        expect(entry.endsWith('/')).toBe(false);
      }
    });

    it('excludes dot-prefixed entries (filters like extractMarkdownFiles)', () => {
      const zip = makeZip({
        '.obsidian/config.json': '{}',
        'notes/real.md': '# Real',
      });

      const entries = listZipEntries(zip);
      // listZipEntries filters dot-paths — only shows files that would be extracted
      expect(entries).not.toContain('.obsidian/config.json');
      expect(entries).toContain('notes/real.md');
    });
  });

  describe('error handling', () => {
    it('throws on invalid ZIP data', () => {
      const badBuffer = new TextEncoder().encode('this is not a zip').buffer as ArrayBuffer;
      expect(() => extractMarkdownFiles(badBuffer)).toThrow(/Failed to extract ZIP/);
    });

    it('throws on invalid ZIP data for extractAllFiles', () => {
      const badBuffer = new Uint8Array([0, 1, 2, 3]).buffer as ArrayBuffer;
      expect(() => extractAllFiles(badBuffer)).toThrow(/Failed to extract ZIP/);
    });

    it('throws on invalid ZIP data for listZipEntries', () => {
      const badBuffer = new TextEncoder().encode('not-a-zip').buffer as ArrayBuffer;
      expect(() => listZipEntries(badBuffer)).toThrow();
    });
  });

  // ============================================================
  // Sprint 6 P1-W: client-side defense-in-depth against malicious
  // ZIP entry paths that would otherwise be uploaded to the backend.
  // ============================================================

  describe('isUnsafeImportPath', () => {
    it('accepts ordinary relative paths', () => {
      expect(isUnsafeImportPath('notes/hello.md')).toBe(false);
      expect(isUnsafeImportPath('a/b/c.md')).toBe(false);
      expect(isUnsafeImportPath('file.md')).toBe(false);
      expect(isUnsafeImportPath('with spaces.md')).toBe(false);
      expect(isUnsafeImportPath('1:00 meeting.md')).toBe(false);
    });

    it('rejects empty', () => {
      expect(isUnsafeImportPath('')).toBe(true);
    });

    it('rejects null bytes', () => {
      expect(isUnsafeImportPath('foo\0bar')).toBe(true);
    });

    it('rejects backslashes', () => {
      expect(isUnsafeImportPath('foo\\bar.md')).toBe(true);
      expect(isUnsafeImportPath('a\\b\\c')).toBe(true);
    });

    it('rejects Unix-absolute paths', () => {
      expect(isUnsafeImportPath('/etc/passwd')).toBe(true);
      expect(isUnsafeImportPath('/tmp/note.md')).toBe(true);
      expect(isUnsafeImportPath('/')).toBe(true);
    });

    it('rejects Windows drive-letter prefixes', () => {
      expect(isUnsafeImportPath('C:')).toBe(true);
      expect(isUnsafeImportPath('C:/Windows/foo.md')).toBe(true);
      expect(isUnsafeImportPath('d:notes/x.md')).toBe(true);
    });

    it('rejects parent-dir segments', () => {
      expect(isUnsafeImportPath('../foo.md')).toBe(true);
      expect(isUnsafeImportPath('a/../b')).toBe(true);
      expect(isUnsafeImportPath('a/..')).toBe(true);
    });

    it('rejects UNC-style double-slash paths', () => {
      expect(isUnsafeImportPath('//server/share/x')).toBe(true);
    });
  });

  describe('extractor filters unsafe paths', () => {
    it('extractAllFiles skips absolute, drive-letter, and parent-dir entries', () => {
      const zip = makeZip({
        'safe.md': '# ok',
        '/etc/passwd': 'evil',
        'C:/Windows/system.md': 'evil',
        '../escape.md': 'evil',
        'inside/../still-escape.md': 'evil',
        'normal/path.md': '# fine',
      });

      const files = extractAllFiles(zip);
      const names = files.map((f) => f.name);
      expect(names).toContain('safe.md');
      expect(names).toContain('normal/path.md');
      expect(names).not.toContain('/etc/passwd');
      expect(names).not.toContain('C:/Windows/system.md');
      expect(names).not.toContain('../escape.md');
      expect(names).not.toContain('inside/../still-escape.md');
    });

    it('extractMarkdownFiles skips unsafe markdown paths', () => {
      const zip = makeZip({
        'good.md': '# ok',
        '/etc/passwd.md': 'evil',
        '../escape.md': 'evil',
      });

      const files = extractMarkdownFiles(zip);
      const names = files.map((f) => f.name);
      expect(names).toContain('good.md');
      expect(names).not.toContain('/etc/passwd.md');
      expect(names).not.toContain('../escape.md');
      expect(files).toHaveLength(1);
    });

    it('listZipEntries hides unsafe entries from the preview', () => {
      const zip = makeZip({
        'good.md': '# ok',
        '/etc/passwd': 'evil',
        '../escape.md': 'evil',
      });

      const entries = listZipEntries(zip);
      expect(entries).toContain('good.md');
      expect(entries).not.toContain('/etc/passwd');
      expect(entries).not.toContain('../escape.md');
    });
  });
});