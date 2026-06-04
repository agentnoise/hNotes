import { describe, it, expect } from 'vitest';
import { isSafeHrefUrl, isSafeLinkUrl } from './urlSafety';

describe('isSafeLinkUrl', () => {
  it.each([
    ['plain https', 'https://example.com'],
    ['plain http', 'http://example.com'],
    ['mailto', 'mailto:someone@example.com'],
    ['tel', 'tel:+18005551234'],
    ['relative path', '/notes/some-note.md'],
    ['relative path no leading slash', 'notes/some-note.md'],
    ['bare hostname', 'example.com'],
    ['anchor only', '#heading'],
    ['leading/trailing whitespace', '  https://example.com  '],
  ])('allows %s', (_label, input) => {
    expect(isSafeLinkUrl(input)).toBe(true);
  });

  it.each([
    ['lowercase javascript:', 'javascript:alert(1)'],
    ['mixed-case javascript:', 'JavaScript:alert(1)'],
    ['surrounding whitespace javascript:', '  javascript:alert(1)  '],
    ['data: URL', 'data:text/html,<script>alert(1)</script>'],
    ['data: with mime type', 'data:image/svg+xml;base64,abc'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['uppercase VBSCRIPT:', 'VBSCRIPT:msgbox(1)'],
  ])('rejects %s', (_label, input) => {
    expect(isSafeLinkUrl(input)).toBe(false);
  });
});

describe('isSafeHrefUrl', () => {
  it.each([
    ['https', 'https://example.com'],
    ['http', 'http://example.com/path?q=1'],
    ['mailto', 'mailto:user@example.com'],
    ['tel', 'tel:+12025550100'],
    ['ftp', 'ftp://files.example.com/'],
  ])('allows %s', (_label, input) => {
    expect(isSafeHrefUrl(input)).toBe(true);
  });

  it.each([
    ['empty string', ''],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,evil'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['unparseable garbage', 'not a url'],
    ['relative path — not a valid URL standalone', '/notes/foo.md'],
    ['bare hostname — not a valid URL standalone', 'example.com'],
    ['anchor only', '#heading'],
  ])('rejects %s', (_label, input) => {
    expect(isSafeHrefUrl(input)).toBe(false);
  });

  it('rejects file: URLs to local resources', () => {
    expect(isSafeHrefUrl('file:///etc/passwd')).toBe(false);
  });
});
