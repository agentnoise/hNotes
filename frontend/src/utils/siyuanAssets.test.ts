import { describe, it, expect } from 'vitest';
import {
  rewriteAssetPath,
  isImageAsset,
  getAssetTargetPath,
  extractTitleImagePath,
  sanitizeTitleForFilename,
} from './siyuanAssets';

describe('siyuanAssets', () => {
  describe('rewriteAssetPath', () => {
    it('rewrites assets/ prefix to .assets/images/', () => {
      expect(rewriteAssetPath('assets/photo.jpg')).toBe('.assets/images/photo.jpg');
    });

    it('strips hash suffix from filename', () => {
      expect(rewriteAssetPath('assets/photo-abc123.jpg')).toBe('.assets/images/photo.jpg');
    });

    it('preserves filenames without hash suffixes', () => {
      expect(rewriteAssetPath('assets/banner.jpg')).toBe('.assets/images/banner.jpg');
    });

    it('preserves short hyphenated names that look intentional', () => {
      expect(rewriteAssetPath('assets/my-file-v2.jpg')).toBe('.assets/images/my-file-v2.jpg');
    });

    it('handles ExcalidrawFiles subdirectory', () => {
      expect(rewriteAssetPath('assets/ExcalidrawFiles/board.excalidraw')).toBe(
        '.assets/images/board.excalidraw',
      );
    });

    it('handles PNG files', () => {
      expect(rewriteAssetPath('assets/diagram-abcdef12.png')).toBe('.assets/images/diagram.png');
    });

    it('handles files with no extension', () => {
      expect(rewriteAssetPath('assets/data-1a2b3c4d')).toBe('.assets/images/data');
    });

    it('handles nested asset paths', () => {
      expect(rewriteAssetPath('assets/subfolder/photo.jpg')).toBe(
        '.assets/images/subfolder/photo.jpg',
      );
    });
  });

  describe('isImageAsset', () => {
    it('returns true for JPG files under assets/', () => {
      expect(isImageAsset('assets/photo.jpg')).toBe(true);
    });

    it('returns true for PNG files under assets/', () => {
      expect(isImageAsset('assets/diagram.png')).toBe(true);
    });

    it('returns true for GIF files under assets/', () => {
      expect(isImageAsset('assets/animation.gif')).toBe(true);
    });

    it('returns false for non-image files under assets/', () => {
      expect(isImageAsset('assets/data.json')).toBe(false);
    });

    it('returns false for .excalidraw files', () => {
      expect(isImageAsset('assets/whiteboard.excalidraw')).toBe(false);
    });

    it('returns false for ExcalidrawFiles directory', () => {
      expect(isImageAsset('assets/ExcalidrawFiles/board.excalidraw')).toBe(false);
    });

    it('returns false for files outside assets/', () => {
      expect(isImageAsset('notes/readme.md')).toBe(false);
    });

    it('returns false for root-level files', () => {
      expect(isImageAsset('photo.jpg')).toBe(false);
    });

    it('handles Windows-style backslashes', () => {
      expect(isImageAsset('assets\\photo.jpg')).toBe(true);
    });
  });

  describe('getAssetTargetPath', () => {
    it('maps assets/ to .assets/images/ with hash stripping', () => {
      expect(getAssetTargetPath('assets/photo-abc123.jpg')).toBe('.assets/images/photo.jpg');
    });

    it('preserves filenames without hashes', () => {
      expect(getAssetTargetPath('assets/banner.png')).toBe('.assets/images/banner.png');
    });
  });

  describe('extractTitleImagePath', () => {
    it('extracts path from double-quoted URL', () => {
      expect(extractTitleImagePath('background-image:url("assets/photo.jpg")')).toBe(
        'assets/photo.jpg',
      );
    });

    it('extracts path from single-quoted URL', () => {
      expect(extractTitleImagePath("background-image:url('assets/photo.jpg')")).toBe(
        'assets/photo.jpg',
      );
    });

    it('extracts path from unquoted URL', () => {
      expect(extractTitleImagePath('background-image:url(assets/photo.jpg)')).toBe(
        'assets/photo.jpg',
      );
    });

    it('handles spaces around URL value', () => {
      expect(extractTitleImagePath('background-image:url( "assets/photo.jpg" )')).toBe(
        'assets/photo.jpg',
      );
    });

    it('returns null for invalid input', () => {
      expect(extractTitleImagePath('not a url')).toBeNull();
    });

    it('returns null for empty string', () => {
      expect(extractTitleImagePath('')).toBeNull();
    });

    it('handles hash-suffixed filenames', () => {
      const result = extractTitleImagePath(
        'background-image:url("assets/photo-abc12345.jpg")',
      );
      expect(result).toBe('assets/photo-abc12345.jpg');
    });
  });

  describe('sanitizeTitleForFilename', () => {
    it('replaces invalid characters with hyphens', () => {
      expect(sanitizeTitleForFilename('My/Note:Test')).toBe('My-Note-Test');
    });

    it('collapses multiple spaces', () => {
      expect(sanitizeTitleForFilename('Hello   World')).toBe('Hello World');
    });

    it('trims whitespace', () => {
      expect(sanitizeTitleForFilename('  Title  ')).toBe('Title');
    });

    it('handles filenames with backslashes and pipes', () => {
      expect(sanitizeTitleForFilename('A\\B|C')).toBe('A-B-C');
    });

    it('preserves valid characters', () => {
      expect(sanitizeTitleForFilename('My Project v2.0')).toBe('My Project v2.0');
    });
  });
});