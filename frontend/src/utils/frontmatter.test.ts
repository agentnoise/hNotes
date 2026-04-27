/**
 * Unit tests for the frontmatter parser utility.
 * Tests: parseFrontmatter, getBannerFromFrontmatter, extractBannerPath
 */

import { describe, it, expect } from 'vitest';
import {
  parseFrontmatter,
  getBannerFromFrontmatter,
  extractBannerPath,
} from '@utils/frontmatter';

describe('parseFrontmatter', () => {
  it('parses simple frontmatter', () => {
    const content = '---\nbanner: images/header.jpg\ntitle: My Note\n---\n# My Note\nContent here';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('images/header.jpg');
    expect(result!['title']).toBe('My Note');
  });

  it('returns null when no frontmatter is present', () => {
    const content = '# Just a note\nNo frontmatter here';
    expect(parseFrontmatter(content)).toBeNull();
  });

  it('returns null for empty frontmatter block', () => {
    const content = '---\n---\n# Note';
    expect(parseFrontmatter(content)).toBeNull();
  });

  it('handles frontmatter with only comments', () => {
    const content = '---\n# This is a comment\n---\n# Note';
    expect(parseFrontmatter(content)).toBeNull();
  });

  it('handles single-quoted values', () => {
    const content = "---\nbanner: 'images/quoted.jpg'\n---\n# Note";
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('images/quoted.jpg');
  });

  it('handles double-quoted values', () => {
    const content = '---\nbanner: "images/quoted.jpg"\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('images/quoted.jpg');
  });

  it('handles unquoted values with spaces after colon', () => {
    const content = '---\nbanner:   images/header.jpg\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('images/header.jpg');
  });

  it('returns null when opening --- is not at start', () => {
    const content = 'Some text\n---\nbanner: images/header.jpg\n---\n# Note';
    expect(parseFrontmatter(content)).toBeNull();
  });

  it('returns null when there is no closing ---', () => {
    const content = '---\nbanner: images/header.jpg\n# Note without closing';
    expect(parseFrontmatter(content)).toBeNull();
  });

  it('handles values with colons (first colon is separator)', () => {
    const content = '---\ntitle: My:Note:With:Colons\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['title']).toBe('My:Note:With:Colons');
  });

  it('skips empty lines in frontmatter', () => {
    const content = '---\n\nbanner: images/header.jpg\n\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('images/header.jpg');
  });

  it('skips comment lines', () => {
    const content = '---\n# A comment\nbanner: images/header.jpg\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('images/header.jpg');
    expect(Object.keys(result!).length).toBe(1);
  });

  it('skips keys with empty values', () => {
    const content = '---\nbanner:\ntitle: My Note\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBeUndefined();
    expect(result!['title']).toBe('My Note');
  });

  it('skips keys with whitespace-only values', () => {
    const content = '---\nbanner:   \ntitle: My Note\n---\n# Note';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBeUndefined();
    expect(result!['title']).toBe('My Note');
  });
});

describe('getBannerFromFrontmatter', () => {
  it('returns banner path when present', () => {
    const fm = { banner: 'images/header.jpg', title: 'My Note' };
    expect(getBannerFromFrontmatter(fm)).toBe('images/header.jpg');
  });

  it('returns null when banner is not present', () => {
    const fm = { title: 'My Note' };
    expect(getBannerFromFrontmatter(fm)).toBeNull();
  });

  it('returns null when frontmatter is null', () => {
    expect(getBannerFromFrontmatter(null)).toBeNull();
  });

  it('returns null for empty banner string', () => {
    const fm = { banner: '   ' };
    expect(getBannerFromFrontmatter(fm)).toBeNull();
  });

  it('trims whitespace from banner value', () => {
    const fm = { banner: '  images/header.jpg  ' };
    expect(getBannerFromFrontmatter(fm)).toBe('images/header.jpg');
  });
});

describe('extractBannerPath', () => {
  it('extracts banner from markdown with frontmatter', () => {
    const content = '---\nbanner: images/header.jpg\ntitle: My Note\n---\n# My Note\nContent';
    expect(extractBannerPath(content)).toBe('images/header.jpg');
  });

  it('returns null when no frontmatter exists', () => {
    const content = '# Just a note\nNo frontmatter';
    expect(extractBannerPath(content)).toBeNull();
  });

  it('returns null when frontmatter has no banner field', () => {
    const content = '---\ntitle: My Note\n---\n# My Note';
    expect(extractBannerPath(content)).toBeNull();
  });

  it('returns null when banner is empty', () => {
    const content = '---\nbanner:\ntitle: My Note\n---\n# My Note';
    // parseFrontmatter skips keys with empty values, so banner key is absent
    expect(extractBannerPath(content)).toBeNull();
  });

  it('handles quoted banner values', () => {
    const content = '---\nbanner: "images/my header.jpg"\n---\n# Note';
    expect(extractBannerPath(content)).toBe('images/my header.jpg');
  });

  it('handles banner at various paths', () => {
    const content = '---\nbanner: photos/2024/vacation/sunset.png\n---\n# Note';
    expect(extractBannerPath(content)).toBe('photos/2024/vacation/sunset.png');
  });
});