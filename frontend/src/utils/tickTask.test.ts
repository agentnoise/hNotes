import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@api/folderOverview', () => ({ setDatabaseTaskDone: vi.fn() }));
vi.mock('@stores/workspaceStore.svelte', () => ({ getActiveWorkspace: () => ({ root_path: '/ws' }) }));
vi.mock('@stores/toast.svelte', () => ({ showToast: vi.fn() }));

import { setDatabaseTaskDone, type FolderOpenTask } from '@api/folderOverview';
import { showToast } from '@stores/toast.svelte';
import { tickDatabaseTask } from './tickTask';

const task: FolderOpenTask = { path: 'Lamp/task.hnotesdb', text: 'Wire it', source: 'database', row_id: 'row_1', status: 'In Progress' };

beforeEach(() => vi.clearAllMocks());

describe('tickDatabaseTask', () => {
  it('ticks, reloads, and undo restores the previous status', async () => {
    vi.mocked(setDatabaseTaskDone).mockResolvedValue({ status: 'Done', previous: 'In Progress' });
    const onChange = vi.fn();
    expect(await tickDatabaseTask(task, onChange)).toBe(true);
    expect(setDatabaseTaskDone).toHaveBeenCalledWith('Lamp/task.hnotesdb', 'row_1', {}, '/ws');
    expect(onChange).toHaveBeenCalledTimes(1);
    const [msg, undo] = vi.mocked(showToast).mock.calls[0];
    expect(msg).toBe('Done: Wire it');
    await undo!();
    expect(setDatabaseTaskDone).toHaveBeenLastCalledWith('Lamp/task.hnotesdb', 'row_1', { status: 'In Progress' }, '/ws');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('undo of a task with no status opens it again', async () => {
    vi.mocked(setDatabaseTaskDone).mockResolvedValue({ status: 'Done', previous: null });
    await tickDatabaseTask(task, vi.fn());
    await vi.mocked(showToast).mock.calls[0][1]!();
    expect(setDatabaseTaskDone).toHaveBeenLastCalledWith('Lamp/task.hnotesdb', 'row_1', { done: false }, '/ws');
  });

  it('says why when it fails, and leaves markdown tasks alone', async () => {
    vi.mocked(setDatabaseTaskDone).mockRejectedValue(new Error('That task no longer exists'));
    const onChange = vi.fn();
    expect(await tickDatabaseTask(task, onChange)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(vi.mocked(showToast).mock.calls[0][0]).toMatch(/no longer exists/);
    expect(await tickDatabaseTask({ path: 'a.md', text: 'x', source: 'markdown', line_number: 3 }, onChange)).toBe(false);
  });
});
