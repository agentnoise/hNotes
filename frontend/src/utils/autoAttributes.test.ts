import { describe, it, expect } from 'vitest';
import {
  resolveAutoAttributeValue,
  applyAutoAttributes,
  isReservedAutoAttributeKey,
  type AutoAttribute,
  type AutoAttrContext,
} from './autoAttributes';
import { parseFrontmatter } from './frontmatter';

const NOW = new Date('2026-06-22T14:30:00.000Z');
const ctx: AutoAttrContext = { title: 'My Note', workspace: 'Second', now: NOW };

describe('resolveAutoAttributeValue', () => {
  it('resolves {{title}} and {{workspace}}', () => {
    expect(resolveAutoAttributeValue('{{title}} in {{workspace}}', ctx)).toBe('My Note in Second');
  });

  it('resolves {{date}} to YYYY-MM-DD and {{datetime}} to ISO', () => {
    expect(resolveAutoAttributeValue('{{date}}', ctx)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(resolveAutoAttributeValue('{{datetime}}', ctx)).toBe(NOW.toISOString());
  });

  it('leaves unknown tokens untouched', () => {
    expect(resolveAutoAttributeValue('{{nope}}', ctx)).toBe('{{nope}}');
  });
});

describe('applyAutoAttributes', () => {
  function attrs(...pairs: [string, string][]): AutoAttribute[] {
    return pairs.map(([key, value]) => ({ key, value }));
  }

  it('adds attributes to blank content with resolved tokens', () => {
    const out = applyAutoAttributes('', attrs(['status', 'draft'], ['created', '{{date}}']), ctx);
    const fm = parseFrontmatter(out);
    expect(fm?.status).toBe('draft');
    expect(fm?.created).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('never overwrites a key already present (template/explicit wins)', () => {
    const existing = '---\nstatus: published\n---\n\nBody';
    const out = applyAutoAttributes(existing, attrs(['status', 'draft'], ['author', 'me']), ctx);
    const fm = parseFrontmatter(out);
    expect(fm?.status).toBe('published'); // kept
    expect(fm?.author).toBe('me'); // still added
    expect(out).toContain('Body'); // body preserved
  });

  it('skips reserved keys case-insensitively (banner/Banner/tags/Tags/  TAGS )', () => {
    const out = applyAutoAttributes(
      '',
      attrs(['banner', 'x.png'], ['Banner', 'x.png'], ['tags', 'a'], ['Tags', 'a'], [' TAGS ', 'a'], ['ok', 'y']),
      ctx,
    );
    const fm = parseFrontmatter(out) ?? {};
    for (const k of ['banner', 'Banner', 'tags', 'Tags', 'TAGS']) {
      expect(fm[k]).toBeUndefined();
    }
    expect(fm.ok).toBe('y');
  });

  it('isReservedAutoAttributeKey is case-insensitive and trims', () => {
    for (const k of ['banner', 'Banner', 'BANNER', 'tags', 'Tags', '  Tags  ']) {
      expect(isReservedAutoAttributeKey(k)).toBe(true);
    }
    for (const k of ['status', 'banners', 'tag', 'created']) {
      expect(isReservedAutoAttributeKey(k)).toBe(false);
    }
  });

  it('skips empty keys and pairs whose value resolves to empty', () => {
    const out = applyAutoAttributes('', attrs(['', 'v'], ['  ', 'v'], ['empty', '   ']), ctx);
    expect(parseFrontmatter(out)).toBeNull();
  });

  it('de-duplicates repeated keys (first wins)', () => {
    const out = applyAutoAttributes('', attrs(['k', 'first'], ['k', 'second']), ctx);
    expect(parseFrontmatter(out)?.k).toBe('first');
  });

  it('returns content unchanged when there are no applicable attributes', () => {
    const content = '# Hello';
    expect(applyAutoAttributes(content, [], ctx)).toBe(content);
  });
});
