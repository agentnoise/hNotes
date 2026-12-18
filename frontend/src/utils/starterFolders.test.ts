import { describe, it, expect } from 'vitest';
import { starterFoldersMessage, STARTER_FOLDERS_LABEL } from './starterFolders';

describe('starterFoldersMessage', () => {
  it('speaks up only when starter folders were asked for and skipped', () => {
    expect(starterFoldersMessage(true, false)).toMatch(/wasn't empty/);
    expect(starterFoldersMessage(true, true)).toBeNull();
    expect(starterFoldersMessage(false, undefined)).toBeNull();
    expect(starterFoldersMessage(true, undefined)).toBeNull();
  });

  it('names the folders', () => {
    expect(STARTER_FOLDERS_LABEL).toBe('Start with folders: Inbox, Projects, Journal, Learning');
  });
});
