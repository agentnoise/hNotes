import { describe, expect, it } from 'vitest';
import { linkRules } from './linkColors';

describe('linkRules', () => {
  it('has a rule for notes that are there, and none for the others', () => {
    const css = linkRules(['Copper', 'Nowhere'], (t) => (t === 'Copper' ? 'red' : null));
    expect(css).toContain('[data-wikilink="Copper"] { border-bottom: 2px solid red; }');
    expect(css).not.toContain('Nowhere');
  });

  it('keeps quotes and backslashes inside the selector', () => {
    expect(linkRules(['a "b" \\c'], () => 'red')).toContain('[data-wikilink="a \\"b\\" \\\\c"]');
  });
});
