import { describe, it, expect } from 'vitest';
import type { FolderOpenTask } from '@api/folderOverview';
import { openTaskKey, isoDate, dueState, dueLabel, taskLocation, openTaskMeta } from './openTask';

const md: FolderOpenTask = { path: 'Projects/Lamp/Parts.md', text: 'Order LED strip', source: 'markdown', line_number: 3 };
const db = (extra: Partial<FolderOpenTask> = {}): FolderOpenTask => ({
  path: 'Projects/Active/Knotbloom/task.hnotesdb',
  text: 'Generate Gcode',
  source: 'database',
  row_id: 'row_1',
  status: 'In Progress',
  ...extra,
});

describe('openTask helpers', () => {
  it('keys markdown tasks by line and database tasks by row', () => {
    expect(openTaskKey(md)).toBe('Projects/Lamp/Parts.md:3');
    expect(openTaskKey(db())).toBe('Projects/Active/Knotbloom/task.hnotesdb#row_1');
  });

  it('formats a local date', () => {
    expect(isoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('classifies due dates against today', () => {
    const today = '2026-12-17';
    expect(dueState(db(), today)).toBeNull();
    expect(dueState(db({ due: '2026-12-16' }), today)).toBe('overdue');
    expect(dueState(db({ due: '2026-12-17' }), today)).toBe('today');
    expect(dueState(db({ due: '2027-01-02' }), today)).toBe('later');
  });

  it('labels due dates', () => {
    const today = '2026-12-17';
    expect(dueLabel(db({ due: '2026-12-17' }), today)).toBe('due today');
    expect(dueLabel(db({ due: '2026-12-20' }), today)).toMatch(/^due .*20/);
    expect(dueLabel(db({ due: '2026-10-02' }), today)).toMatch(/^overdue · /);
    expect(dueLabel(db({ due: '2027-01-02' }), today)).toMatch(/2027/);
    expect(dueLabel(md, today)).toBe('');
  });

  it('names the project folder for database tasks and the note for markdown tasks', () => {
    expect(taskLocation(db())).toBe('Knotbloom');
    expect(taskLocation(md)).toBe('Parts');
    expect(taskLocation({ ...db(), path: 'Task.hnotesdb' })).toBe('Task.hnotesdb');
  });

  it('joins status, due and location', () => {
    expect(openTaskMeta(db({ due: '2026-12-17' }), '2026-12-17')).toBe('In Progress · due today · Knotbloom');
    expect(openTaskMeta(db({ status: undefined }), '2026-12-17', false)).toBe('');
    expect(openTaskMeta(md, '2026-12-17')).toBe('Parts');
  });
});
