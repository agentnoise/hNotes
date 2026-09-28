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

import {
  globToRegExp,
  matchesGlob,
  ruleMatches,
  applyAutoAttributeRules,
  type AutoAttrRule,
} from './autoAttributes';
import { extractTags } from './frontmatter';

describe('globToRegExp / matchesGlob', () => {
  it('empty pattern matches anything', () => {
    expect(globToRegExp('')).toBeNull();
    expect(matchesGlob('', 'anything/at/all')).toBe(true);
  });

  it('exact folder matches only itself', () => {
    expect(matchesGlob('projects', 'projects')).toBe(true);
    expect(matchesGlob('projects', 'projects/sub')).toBe(false);
    expect(matchesGlob('projects', 'other')).toBe(false);
  });

  it('single * matches within one segment', () => {
    expect(matchesGlob('projects/*', 'projects/acme')).toBe(true);
    expect(matchesGlob('projects/*', 'projects/acme/deep')).toBe(false);
    expect(matchesGlob('projects/*', 'projects')).toBe(false);
  });

  it('trailing /** matches the base and any depth', () => {
    expect(matchesGlob('projects/**', 'projects')).toBe(true);
    expect(matchesGlob('projects/**', 'projects/acme')).toBe(true);
    expect(matchesGlob('projects/**', 'projects/acme/deep')).toBe(true);
    expect(matchesGlob('projects/**', 'other')).toBe(false);
  });

  it('name globs: contains and single-char', () => {
    expect(matchesGlob('*meeting*', 'weekly-meeting-notes')).toBe(true);
    expect(matchesGlob('*meeting*', 'standup')).toBe(false);
    expect(matchesGlob('20??-??-??', '2026-09-18')).toBe(true);
    expect(matchesGlob('20??-??-??', 'not-a-date')).toBe(false);
  });

  it('is case-insensitive', () => {
    expect(matchesGlob('Projects/**', 'projects/acme')).toBe(true);
    expect(matchesGlob('*Meeting*', 'weekly-meeting')).toBe(true);
  });
});

describe('ruleMatches', () => {
  const rule: AutoAttrRule = {
    id: 'r',
    name: '*meeting*',
    folders: [{ folder: 'projects/**', attributes: [], tags: [] }],
  };
  it('requires both folder and name to match', () => {
    expect(ruleMatches(rule, { title: 'team-meeting', workspace: 'W', folder: 'projects/acme' })).toBe(true);
    expect(ruleMatches(rule, { title: 'team-meeting', workspace: 'W', folder: 'journal' })).toBe(false);
    expect(ruleMatches(rule, { title: 'standup', workspace: 'W', folder: 'projects/acme' })).toBe(false);
  });
  it('an empty folder glob matches any folder', () => {
    const anyRule: AutoAttrRule = { id: 'a', name: '', folders: [{ folder: '', attributes: [], tags: [] }] };
    expect(ruleMatches(anyRule, { title: 'x', workspace: 'W', folder: 'whatever' })).toBe(true);
  });
  it('a rule with no folder scopes matches nothing', () => {
    const empty: AutoAttrRule = { id: 'e', name: '', folders: [] };
    expect(ruleMatches(empty, { title: 'x', workspace: 'W', folder: 'whatever' })).toBe(false);
  });
  it('matches when ANY of several folder scopes match', () => {
    const multi: AutoAttrRule = {
      id: 'm',
      name: '',
      folders: [
        { folder: 'projects/**', attributes: [], tags: [] },
        { folder: 'clients/**', attributes: [], tags: [] },
        { folder: 'inbox', attributes: [], tags: [] },
      ],
    };
    expect(ruleMatches(multi, { title: 'n', workspace: 'W', folder: 'projects/acme' })).toBe(true);
    expect(ruleMatches(multi, { title: 'n', workspace: 'W', folder: 'clients/beta' })).toBe(true);
    expect(ruleMatches(multi, { title: 'n', workspace: 'W', folder: 'inbox' })).toBe(true);
    expect(ruleMatches(multi, { title: 'n', workspace: 'W', folder: 'journal' })).toBe(false);
  });
});

describe('applyAutoAttributeRules', () => {
  const baseCtx: AutoAttrContext = { title: 'team-meeting', workspace: 'W', folder: 'projects/acme', now: NOW };

  it('applies attributes and tags from a matching folder scope', () => {
    const rules: AutoAttrRule[] = [
      { id: 'r1', name: '', folders: [{ folder: 'projects/**', attributes: [{ key: 'status', value: 'active' }], tags: ['work', '{{folder}}'] }] },
    ];
    const out = applyAutoAttributeRules('# Hi', rules, baseCtx);
    const fm = parseFrontmatter(out)!;
    expect(fm.status).toBe('active');
    expect(extractTags(out)).toEqual(['work', 'acme']); // {{folder}} → last segment
  });

  it('skips non-matching folder scopes', () => {
    const rules: AutoAttrRule[] = [
      { id: 'r', name: '', folders: [{ folder: 'journal/**', attributes: [{ key: 'x', value: '1' }], tags: ['j'] }] },
    ];
    expect(applyAutoAttributeRules('# Hi', rules, baseCtx)).toBe('# Hi');
  });

  it('applies different tags/attributes per folder within one rule', () => {
    const rules: AutoAttrRule[] = [
      {
        id: 'r',
        name: '',
        folders: [
          { folder: 'projects/**', attributes: [{ key: 'kind', value: 'project' }], tags: ['work'] },
          { folder: 'journal/**', attributes: [{ key: 'kind', value: 'journal' }], tags: ['personal'] },
        ],
      },
    ];
    const inProjects = applyAutoAttributeRules('# Hi', rules, { title: 't', workspace: 'W', folder: 'projects/acme', now: NOW });
    expect(parseFrontmatter(inProjects)!.kind).toBe('project');
    expect(extractTags(inProjects)).toEqual(['work']);

    const inJournal = applyAutoAttributeRules('# Hi', rules, { title: 't', workspace: 'W', folder: 'journal/2026', now: NOW });
    expect(parseFrontmatter(inJournal)!.kind).toBe('journal');
    expect(extractTags(inJournal)).toEqual(['personal']);
  });

  it('unions tags across multiple matching scopes, case-insensitive dedupe', () => {
    const rules: AutoAttrRule[] = [
      { id: 'r1', name: '', folders: [{ folder: 'projects/**', attributes: [], tags: ['Work'] }] },
      { id: 'r2', name: '*meeting*', folders: [{ folder: '', attributes: [], tags: ['work', 'meeting'] }] },
    ];
    expect(extractTags(applyAutoAttributeRules('# Hi', rules, baseCtx))).toEqual(['Work', 'meeting']);
  });

  it('existing frontmatter and earlier scopes win for attributes', () => {
    const rules: AutoAttrRule[] = [
      { id: 'r1', name: '', folders: [{ folder: 'projects/**', attributes: [{ key: 'status', value: 'first' }], tags: [] }] },
      { id: 'r2', name: '', folders: [{ folder: '', attributes: [{ key: 'status', value: 'second' }, { key: 'author', value: 'me' }], tags: [] }] },
    ];
    const out = applyAutoAttributeRules('---\nstatus: keep\n---\n# Hi', rules, baseCtx);
    const fm = parseFrontmatter(out)!;
    expect(fm.status).toBe('keep'); // existing wins
    expect(fm.author).toBe('me');   // gap filled by r2
  });

  it('never writes the reserved tags/banner keys as attributes', () => {
    const rules: AutoAttrRule[] = [
      { id: 'r', name: '', folders: [{ folder: '', attributes: [{ key: 'tags', value: 'nope' }, { key: 'banner', value: 'nope' }], tags: ['real'] }] },
    ];
    const out = applyAutoAttributeRules('# Hi', rules, baseCtx);
    const fm = parseFrontmatter(out)!;
    expect(fm.banner).toBeUndefined();
    expect(extractTags(out)).toEqual(['real']); // tags only via the tags field
  });
});
