// §71 follow-up — tick a database task done from a task list (Today, folder
// pages), with an Undo toast that puts the previous status back.

import { setDatabaseTaskDone, type FolderOpenTask } from '@api/folderOverview';
import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
import { showToast } from '@stores/toast.svelte';

/** Tick `task` done. `onChange` runs after the tick and after an undo, to
 *  reload the list. Returns false (and says why) when it failed. */
export async function tickDatabaseTask(task: FolderOpenTask, onChange: () => void): Promise<boolean> {
  if (task.source !== 'database' || !task.row_id) return false;
  const rowId = task.row_id;
  const root = getActiveWorkspace()?.root_path;
  try {
    const change = await setDatabaseTaskDone(task.path, rowId, {}, root);
    onChange();
    showToast(`Done: ${task.text}`, async () => {
      await setDatabaseTaskDone(
        task.path,
        rowId,
        change.previous ? { status: change.previous } : { done: false },
        root,
      );
      onChange();
    });
    return true;
  } catch (err) {
    showToast(`Couldn't tick "${task.text}": ${err instanceof Error ? err.message : 'error'}`);
    return false;
  }
}
