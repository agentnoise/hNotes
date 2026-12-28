import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FOLDER_PICTURES } from './folderPictures';

const ART = 'public/art';

describe('FOLDER_PICTURES', () => {
  it('has a file and a line in SOURCES.md for every picture, and no others', () => {
    const ids = FOLDER_PICTURES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !existsSync(`${ART}/${id}.webp`))).toEqual([]);
    expect(readdirSync(ART).filter((f) => f.endsWith('.webp'))).toHaveLength(ids.length);
    const sources = readFileSync(`${ART}/SOURCES.md`, 'utf8');
    for (const { id, title, by, source } of FOLDER_PICTURES) {
      expect(sources).toContain(`| \`${id}.webp\` | ${title} | ${by} | <${source}> `);
    }
  });
});
