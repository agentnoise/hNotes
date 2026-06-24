import { describe, it, expect } from 'vitest';
import { stripFrontmatter, extractSection, resolveTransclusionBody } from './sectionSlice';

describe('stripFrontmatter', () => {
  it('removes a leading YAML block', () => {
    expect(stripFrontmatter('---\ntitle: X\ntags: a\n---\nBody here')).toBe('Body here');
  });
  it('leaves content without frontmatter untouched', () => {
    expect(stripFrontmatter('# Heading\nBody')).toBe('# Heading\nBody');
  });
  it('does not treat a mid-document --- as frontmatter', () => {
    expect(stripFrontmatter('Intro\n\n---\n\nMore')).toBe('Intro\n\n---\n\nMore');
  });
});

const DOC = [
  '# Title',
  'Intro line.',
  '',
  '## Alpha',
  'Alpha body.',
  '',
  '### Alpha child',
  'Nested.',
  '',
  '## Beta',
  'Beta body.',
].join('\n');

describe('extractSection', () => {
  it('slices a section up to the next same-level heading (incl. deeper children)', () => {
    expect(extractSection(DOC, 'Alpha')).toBe(
      ['## Alpha', 'Alpha body.', '', '### Alpha child', 'Nested.'].join('\n'),
    );
  });
  it('stops at the next same-or-higher heading', () => {
    expect(extractSection(DOC, 'Beta')).toBe(['## Beta', 'Beta body.'].join('\n'));
  });
  it('matches case-insensitively', () => {
    expect(extractSection(DOC, 'alpha child')).toBe(['### Alpha child', 'Nested.'].join('\n'));
  });
  it('returns null for a missing heading', () => {
    expect(extractSection(DOC, 'Gamma')).toBeNull();
  });

  it('matches the visible text of a heading with inline markdown', () => {
    const doc = '# R~~emove the tagline~~\nBody.\n\n# Next\nx';
    // Anchor written as the rendered text (no ~~) still resolves.
    expect(extractSection(doc, 'Remove the tagline')).toBe('# R~~emove the tagline~~\nBody.');
    expect(extractSection(doc, '**Next**')).toBe('# Next\nx');
  });
});

describe('resolveTransclusionBody', () => {
  it('whole note: strips frontmatter, no missing flag', () => {
    const r = resolveTransclusionBody('---\na: 1\n---\n# H\nBody', null);
    expect(r).toEqual({ body: '# H\nBody', missingSection: false });
  });
  it('anchor present: slices the section', () => {
    const r = resolveTransclusionBody(DOC, 'Beta');
    expect(r.body).toContain('Beta body.');
    expect(r.missingSection).toBe(false);
  });
  it('anchor missing: flags missingSection', () => {
    expect(resolveTransclusionBody(DOC, 'Nope')).toEqual({ body: '', missingSection: true });
  });
});
