import { describe, it, expect } from 'vitest';
import { fileExtension, stripExtension } from './fileNames';

describe('fileExtension', () => {
  it('returns the last extension as written', () => {
    expect(fileExtension('Paper.PDF')).toBe('.PDF');
    expect(fileExtension('Sketch.wnote')).toBe('.wnote');
    expect(fileExtension('v1.2 notes.md')).toBe('.md');
  });
  it('is empty without one', () => {
    expect(fileExtension('README')).toBe('');
    expect(fileExtension('.hidden')).toBe('');
  });
});

describe('stripExtension', () => {
  it('drops a typed extension in any case', () => {
    expect(stripExtension('Paper.pdf', '.PDF')).toBe('Paper');
  });
  it('keeps other dots, and names with nothing to drop', () => {
    expect(stripExtension('v1.2', '.md')).toBe('v1.2');
    expect(stripExtension('.md', '.md')).toBe('.md');
    expect(stripExtension('Folder', '')).toBe('Folder');
  });
});
