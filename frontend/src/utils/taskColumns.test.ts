import { describe, it, expect } from 'vitest';
import { looksLikeTasks } from './taskColumns';
import type { ColumnDef } from '@app-types/index';

const col = (name: string, type: ColumnDef['type'], options?: string[]): ColumnDef => ({ id: name, name, type, options });

describe('looksLikeTasks', () => {
  it('needs a select column with a done option', () => {
    expect(looksLikeTasks([col('Status', 'select', ['To Do', ' DONE '])])).toBe(true);
    expect(looksLikeTasks([col('Status', 'select', ['Open', 'Closed'])])).toBe(false);
    expect(looksLikeTasks([col('Status', 'multi_select', ['Done'])])).toBe(false);
    expect(looksLikeTasks([col('Status', 'select')])).toBe(false);
    expect(looksLikeTasks([])).toBe(false);
  });

  it('goes by the column named Status, else by the first select', () => {
    const stage = col('Stage', 'select', ['Done']);
    expect(looksLikeTasks([stage])).toBe(true);
    expect(looksLikeTasks([stage, col('status', 'select', ['Open'])])).toBe(false);
  });
});
