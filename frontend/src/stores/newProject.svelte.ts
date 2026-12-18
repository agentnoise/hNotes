/**
 * §74 "New project": the modal's open state and the create action. A project
 * is a folder made from the workspace's "Project" folder template (a page
 * and a Task database by default) inside Today's projects folder.
 */
import { createProject } from '@api/templates';
import { ApiRequestError } from '@api/client';
import { getActiveWorkspace } from './workspaceStore.svelte';
import { resolveProjectsFolder, DEFAULT_PROJECTS_FOLDERS } from './todayPrefs.svelte';
import { refreshTree } from './fileTree.svelte';
import { openTab } from './tabs.svelte';
import { showToast } from './toast.svelte';

let open = $state(false);

export function isNewProjectOpen(): boolean {
  return open;
}

export function openNewProject(): void {
  open = true;
}

export function closeNewProject(): void {
  open = false;
}

/** Where a new project goes: Today's projects folder, else `Projects/Active`
 *  (created on the way). */
export function newProjectFolder(): string {
  return resolveProjectsFolder() ?? DEFAULT_PROJECTS_FOLDERS[0];
}

/** Create the project and open its page. Returns an error message to show
 *  in the modal, or null on success (the modal closes). */
export async function submitNewProject(name: string): Promise<string | null> {
  const trimmed = name.trim();
  if (!trimmed) return 'Give the project a name';
  if (/[\\/]/.test(trimmed)) return "A project name can't contain / or \\";
  try {
    const made = await createProject(trimmed, newProjectFolder(), getActiveWorkspace()?.root_path);
    await refreshTree();
    openTab(made.page);
    open = false;
    showToast(
      made.template_created
        ? `Created ${trimmed}. New projects use the "Project" template; edit it to change what they start with.`
        : `Created ${trimmed}`,
    );
    return null;
  } catch (err) {
    return err instanceof ApiRequestError ? (err.body?.error ?? err.message) : 'Could not create the project';
  }
}
