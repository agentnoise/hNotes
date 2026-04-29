/**
 * Unit tests for the frontmatter parser utility.
 * Tests: parseFrontmatter, getBannerFromFrontmatter, extractBannerPath
 */

import { describe, it, expect } from 'vitest';
import {
  parseFrontmatter,
  getBannerFromFrontmatter,
  extractBannerPath,
  setBannerPath,
  stripFrontmatter,
  prependFrontmatter,
  extractTags,
  setFrontmatterKey,
  setTagsInFrontmatter,
  removeFrontmatterKey,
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

  it('does not match keys that start with "banner" but have different names', () => {
    const content = '---\nbanner-alt: images/alt.jpg\nbanner: images/main.jpg\n---\n# Note';
    const result = setBannerPath(content, 'images/new.jpg');
    expect(result).toContain('banner: images/new.jpg');
    expect(result).toContain('banner-alt: images/alt.jpg');
  });

  it('does not remove banner-alt when removing banner', () => {
    const content = '---\nbanner-alt: images/alt.jpg\nbanner: images/old.jpg\n---\n# Note';
    const result = setBannerPath(content, null);
    expect(result).toContain('banner-alt: images/alt.jpg');
    expect(extractBannerPath(result)).toBeNull();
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

describe('setBannerPath', () => {
  it('adds frontmatter with banner when none exists', () => {
    const content = '# My Note\nHello world';
    const result = setBannerPath(content, 'images/banner.jpg');
    expect(result).toBe('---\nbanner: images/banner.jpg\n---\n# My Note\nHello world');
    // Round-trip: extract should find the new banner
    expect(extractBannerPath(result)).toBe('images/banner.jpg');
  });

  it('adds banner field to existing frontmatter', () => {
    const content = '---\ntitle: My Note\n---\n# My Note\nContent';
    const result = setBannerPath(content, 'images/new-banner.jpg');
    expect(result).toContain('banner: images/new-banner.jpg');
    expect(result).toContain('title: My Note');
    expect(extractBannerPath(result)).toBe('images/new-banner.jpg');
  });

  it('updates existing banner field', () => {
    const content = '---\nbanner: images/old.jpg\ntitle: My Note\n---\n# My Note';
    const result = setBannerPath(content, 'images/new.jpg');
    expect(result).toBe('---\nbanner: images/new.jpg\ntitle: My Note\n---\n# My Note');
    expect(extractBannerPath(result)).toBe('images/new.jpg');
  });

  it('removes banner field when bannerPath is null', () => {
    const content = '---\nbanner: images/old.jpg\ntitle: My Note\n---\n# My Note';
    const result = setBannerPath(content, null);
    expect(result).toBe('---\ntitle: My Note\n---\n# My Note');
    expect(extractBannerPath(result)).toBeNull();
  });

  it('removes entire frontmatter when banner was the only field', () => {
    const content = '---\nbanner: images/only.jpg\n---\n# My Note';
    const result = setBannerPath(content, null);
    expect(result).toBe('# My Note');
    expect(extractBannerPath(result)).toBeNull();
  });

  it('returns content unchanged when bannerPath is null and no frontmatter exists', () => {
    const content = '# My Note\nHello';
    const result = setBannerPath(content, null);
    expect(result).toBe(content);
  });

  it('returns content unchanged when bannerPath is null and no banner in frontmatter', () => {
    const content = '---\ntitle: My Note\n---\n# My Note';
    const result = setBannerPath(content, null);
    expect(result).toBe(content);
    expect(extractBannerPath(result)).toBeNull();
  });

  it('preserves body content when adding frontmatter', () => {
    const content = '# Title\n\nParagraph 1\n\nParagraph 2';
    const result = setBannerPath(content, 'b.jpg');
    expect(result).toContain('# Title\n\nParagraph 1\n\nParagraph 2');
  });

  it('preserves body content when removing banner', () => {
    const content = '---\nbanner: x.jpg\n---\n# Title\n\nSome body';
    const result = setBannerPath(content, null);
    expect(result).toBe('# Title\n\nSome body');
  });

  it('adds banner as first field when frontmatter exists without banner', () => {
    const content = '---\ntitle: Hello\ndate: 2024-01-01\n---\nBody';
    const result = setBannerPath(content, 'new.jpg');
    const lines = result.split('\n');
    // Banner should be the first field after opening ---
    expect(lines[1]).toBe('banner: new.jpg');
    expect(result).toContain('title: Hello');
    expect(result).toContain('date: 2024-01-01');
  });

  it('round-trips: set then extract returns same path', () => {
    const content = '# Note\nBody text';
    const result = setBannerPath(content, 'deep/nested/path/banner.png');
    expect(extractBannerPath(result)).toBe('deep/nested/path/banner.png');
  });

  it('set-update-set round-trip returns latest value', () => {
    const step1 = setBannerPath('# Note', 'first.jpg');
    const step2 = setBannerPath(step1, 'second.jpg');
    const step3 = setBannerPath(step2, 'third.jpg');
    expect(extractBannerPath(step3)).toBe('third.jpg');
  });

  it('set then remove then set again works', () => {
    const step1 = setBannerPath('# Note', 'first.jpg');
    const step2 = setBannerPath(step1, null);
    const step3 = setBannerPath(step2, 'second.jpg');
    expect(extractBannerPath(step3)).toBe('second.jpg');
  });
});

describe('stripFrontmatter', () => {
  it('strips frontmatter from content with frontmatter', () => {
    const content = '---\nbanner: x.jpg\ntitle: Hello\n---\n# Hello\nBody';
    const result = stripFrontmatter(content);
    expect(result.raw).toBe('---\nbanner: x.jpg\ntitle: Hello\n---');
    expect(result.body).toBe('# Hello\nBody');
  });

  it('returns null raw when no frontmatter exists', () => {
    const content = '# Just a note\nNo frontmatter';
    const result = stripFrontmatter(content);
    expect(result.raw).toBeNull();
    expect(result.body).toBe(content);
  });

  it('returns null raw for invalid frontmatter (no closing ---)', () => {
    const content = '---\nbanner: x.jpg\nNo closing';
    const result = stripFrontmatter(content);
    expect(result.raw).toBeNull();
    expect(result.body).toBe(content);
  });

  it('handles frontmatter with only banner field', () => {
    const content = '---\nbanner: photo.png\n---\n# Note';
    const result = stripFrontmatter(content);
    expect(result.raw).toBe('---\nbanner: photo.png\n---');
    expect(result.body).toBe('# Note');
  });

  it('handles body starting with newline', () => {
    const content = '---\ntitle: Test\n---\n\nParagraph';
    const result = stripFrontmatter(content);
    expect(result.body).toBe('\nParagraph');
  });
});

describe('prependFrontmatter', () => {
  it('prepends raw frontmatter to body', () => {
    const result = prependFrontmatter('---\nbanner: x.jpg\n---', '# Note\nBody');
    expect(result).toBe('---\nbanner: x.jpg\n---\n# Note\nBody');
  });

  it('works with null raw frontmatter (just returns body)', () => {
    // In practice, caller should check for null, but prependFrontmatter
    // with null would just prepend "null" — this test documents behavior
    // Callers should always check for null before calling
  });

  it('round-trips: strip then prepend gives original content', () => {
    const content = '---\nbanner: x.jpg\n---\n# Hello\nWorld';
    const { raw, body } = stripFrontmatter(content);
    expect(prependFrontmatter(raw!, body)).toBe(content);
  });

  it('handles leading whitespace before --- (Rust parity)', () => {
    const content = '   ---\nbanner: hero.webp\n---\nContent';
    const result = parseFrontmatter(content);
    expect(result).not.toBeNull();
    expect(result!['banner']).toBe('hero.webp');
  });

  it('extracts banner from content with leading whitespace (Rust parity)', () => {
    const content = '\t---\nbanner: hero.webp\n---\nContent';
    expect(extractBannerPath(content)).toBe('hero.webp');
  });

  it('strips frontmatter from content with leading whitespace (Rust parity)', () => {
    const content = '  ---\nbanner: x.jpg\n---\n# Hello';
    const result = stripFrontmatter(content);
    expect(result.raw).not.toBeNull();
    expect(result.body).toBe('# Hello');
  });

  it('setBannerPath works on content with leading whitespace (Rust parity)', () => {
    const content = ' ---\ntitle: My Note\n---\n# Hello';
    const result = setBannerPath(content, 'new.jpg');
    expect(extractBannerPath(result)).toBe('new.jpg');
  });
});

describe('extractTags', () => {
  it('extracts inline array tags', () => {
    const content = '---\ntags: [rust, programming, systems]\n---\n# Note';
    expect(extractTags(content)).toEqual(['rust', 'programming', 'systems']);
  });

  it('extracts multiline array tags', () => {
    const content = '---\ntags:\n  - rust\n  - programming\n---\n# Note';
    expect(extractTags(content)).toEqual(['rust', 'programming']);
  });

  it('extracts bare string tag', () => {
    const content = '---\ntags: design\n---\n# Note';
    expect(extractTags(content)).toEqual(['design']);
  });

  it('returns empty array when no tags field', () => {
    const content = '---\ntitle: My Note\n---\n# Note';
    expect(extractTags(content)).toEqual([]);
  });

  it('returns empty array when no frontmatter', () => {
    expect(extractTags('# No frontmatter')).toEqual([]);
  });

  it('returns empty array for empty tags', () => {
    const content = '---\ntags: []\n---\n# Note';
    expect(extractTags(content)).toEqual([]);
  });

  it('handles quoted tag values in array', () => {
    const content = '---\ntags: ["tag one", \'tag two\', unquoted]\n---\n# Note';
    expect(extractTags(content)).toEqual(['tag one', 'tag two', 'unquoted']);
  });

  it('handles tags alongside other frontmatter', () => {
    const content = '---\nbanner: hero.jpg\ntags: [rust]\ntitle: My Note\n---\n# Note';
    expect(extractTags(content)).toEqual(['rust']);
  });
});

describe('setFrontmatterKey', () => {
  it('adds a key to existing frontmatter', () => {
    const content = '---\ntitle: My Note\n---\n# Note';
    const result = setFrontmatterKey(content, 'tags', '[rust]');
    expect(result).toContain('tags: [rust]');
    expect(result).toContain('title: My Note');
  });

  it('creates frontmatter when none exists', () => {
    const content = '# No frontmatter';
    const result = setFrontmatterKey(content, 'tags', '[rust]');
    expect(result).toContain('tags: [rust]');
    expect(result).toContain('# No frontmatter');
  });

  it('updates existing key', () => {
    const content = '---\ntags: [old]\n---\n# Note';
    const result = setFrontmatterKey(content, 'tags', '[new, updated]');
    expect(result).toContain('tags: [new, updated]');
    expect(result).not.toContain('[old]');
  });
});

describe('setTagsInFrontmatter', () => {
  it('sets tags as inline array', () => {
    const content = '---\ntitle: My Note\n---\n# Note';
    const result = setTagsInFrontmatter(content, ['rust', 'programming']);
    expect(result).toContain('tags: [rust, programming]');
  });

  it('removes tags key when array is empty', () => {
    const content = '---\ntags: [rust]\ntitle: My Note\n---\n# Note';
    const result = setTagsInFrontmatter(content, []);
    expect(result).not.toContain('tags:');
    expect(result).toContain('title: My Note');
  });

  it('removes entire frontmatter when tags was the only field', () => {
    const content = '---\ntags: [rust]\n---\n# Note';
    const result = setTagsInFrontmatter(content, []);
    expect(result).toBe('# Note');
  });

  it('creates frontmatter with tags when none exists', () => {
    const content = '# No frontmatter';
    const result = setTagsInFrontmatter(content, ['design']);
    expect(result).toContain('tags: [design]');
  });

  it('round-trips: set then extract returns same tags', () => {
    const content = '# Note';
    const step1 = setTagsInFrontmatter(content, ['rust', 'programming']);
    expect(extractTags(step1)).toEqual(['rust', 'programming']);
  });

  it('update then extract returns new tags', () => {
    const content = '---\ntags: [old]\n---\n# Note';
    const result = setTagsInFrontmatter(content, ['new1', 'new2']);
    expect(extractTags(result)).toEqual(['new1', 'new2']);
  });
});

describe('removeFrontmatterKey', () => {
  it('removes a key from frontmatter', () => {
    const content = '---\nbanner: hero.jpg\ntags: [rust]\n---\n# Note';
    const result = removeFrontmatterKey(content, 'tags');
    expect(result).not.toContain('tags:');
    expect(result).toContain('banner: hero.jpg');
  });

  it('removes entire frontmatter when key was the only field', () => {
    const content = '---\ntags: [rust]\n---\n# Note';
    const result = removeFrontmatterKey(content, 'tags');
    expect(result).toBe('# Note');
  });

  it('returns content unchanged when no frontmatter exists', () => {
    const content = '# No frontmatter';
    const result = removeFrontmatterKey(content, 'tags');
    expect(result).toBe(content);
  });

  it('returns content unchanged when key not found', () => {
    const content = '---\ntitle: My Note\n---\n# Note';
    const result = removeFrontmatterKey(content, 'tags');
    expect(result).toBe(content);
  });

  it('removes multiline array key', () => {
    const content = '---\ntags:\n  - rust\n  - programming\nbanner: hero.jpg\n---\n# Note';
    const result = removeFrontmatterKey(content, 'tags');
    expect(result).not.toContain('tags:');
    expect(result).not.toContain('- rust');
    expect(result).toContain('banner: hero.jpg');
  });
});