import { common, createLowlight } from 'lowlight';
import { describe, expect, it } from 'vitest';
import { cleanLanguage, CODE_LANGUAGES, languageName } from './codeLanguages';

describe('code languages', () => {
  it('offers only what can be colored, in order and once', () => {
    const lowlight = createLowlight(common);
    expect(CODE_LANGUAGES.filter(([value]) => !lowlight.registered(value))).toEqual([]);
    expect(new Set(CODE_LANGUAGES.map(([value]) => value)).size).toBe(CODE_LANGUAGES.length);
  });

  it('names short forms, and leaves others as they are', () => {
    expect(languageName('js')).toBe('JavaScript');
    expect(languageName('python')).toBe('Python');
    expect(languageName('gcode')).toBe('gcode');
  });

  it('makes a typed name fit the first line of a block', () => {
    expect(cleanLanguage(' Objective C`')).toBe('objectivec');
    expect(cleanLanguage('C++')).toBe('c++');
  });
});
