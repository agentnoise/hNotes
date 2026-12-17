import { describe, it, expect } from 'vitest';
import { overviewNotePath, overviewFolderOf, isOverviewNotePath, overviewDisplayName } from './overviewNote';

describe('overviewNote', () => {
  it('overviewNotePath mirrors the backend naming', () => {
    expect(overviewNotePath('projects')).toBe('projects/.projects.md');
    expect(overviewNotePath('clients/acme')).toBe('clients/acme/.acme.md');
    expect(overviewNotePath('/clients/acme/')).toBe('clients/acme/.acme.md');
  });

  it("isOverviewNotePath recognises only a folder's own overview note", () => {
    expect(isOverviewNotePath('projects/.projects.md')).toBe(true);
    expect(isOverviewNotePath('clients/acme/.acme.md')).toBe(true);
    expect(isOverviewNotePath('clients/acme/.other.md')).toBe(false);
    expect(isOverviewNotePath('clients/acme/acme.md')).toBe(false);
    expect(isOverviewNotePath('.root.md')).toBe(false);
    expect(isOverviewNotePath('projects/Alpha.md')).toBe(false);
  });

  it('overviewFolderOf returns the folder, or null for other notes', () => {
    expect(overviewFolderOf('Projects/Active/.Active.md')).toBe('Projects/Active');
    expect(overviewFolderOf('/Projects/.Projects.md')).toBe('Projects');
    expect(overviewFolderOf('Projects/Plan.md')).toBeNull();
  });

  it('overviewDisplayName is the folder name', () => {
    expect(overviewDisplayName('Projects/Active/.Active.md')).toBe('Active');
    expect(overviewDisplayName('Projects/Plan.md')).toBeNull();
  });
});
