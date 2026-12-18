/**
 * §73 — starter folders for a new workspace. The backend creates them
 * (`workspaces::starter`) only when the chosen folder is empty; this holds
 * the checkbox wording and the message for when it was skipped.
 */

export const STARTER_FOLDER_NAMES = ['Inbox', 'Projects', 'Journal', 'Learning'] as const;

export const STARTER_FOLDERS_LABEL = `Start with folders: ${STARTER_FOLDER_NAMES.join(', ')}`;

export const STARTER_FOLDERS_HINT =
  'Only for an empty folder. Today and daily notes are set up to use them.';

/** The message to show after creating a workspace, if any. */
export function starterFoldersMessage(
  requested: boolean,
  added: boolean | undefined,
): string | null {
  if (!requested || added !== false) return null;
  return "The folder wasn't empty, so no starter folders were added.";
}
