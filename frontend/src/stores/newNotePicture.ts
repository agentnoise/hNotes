/**
 * "Picture on new notes" (Settings → Editor): gives a note that is being
 * created a random picture at the top, from the artwork shipped with the app
 * or the images in the workspace. Folder overview notes don't get one: a
 * folder has a picture of its own. No problem here may stop a note from being
 * created, so it then goes without.
 */
import { getNote, listAssets, updateNote } from '@api/client';
import { FOLDER_PICTURES } from '@constants/folderPictures';
import { copyArtwork } from '@utils/artwork';
import { extractBannerPath, setBannerPath } from '@utils/frontmatter';
import { seedAutoAttributesIntoNote, seedNewNoteContent } from './autoAttributesSeed';
import { getNewNotePicture } from './editorPrefs.svelte';

/** Copies of the shipped artworks are among the workspace's images. */
function isArtworkCopy(name: string): boolean {
  return FOLDER_PICTURES.some(({ id }) => name === `${id}.webp`);
}

/** Path in the workspace of a random picture, or null for none. */
async function pickPicture(root?: string): Promise<string | null> {
  const from = getNewNotePicture();
  if (from === 'off') return null;
  try {
    const uploads =
      from === 'artwork' ? [] : (await listAssets(root)).assets.filter((a) => !isArtworkCopy(a.name)).map((a) => a.path);
    const artworks = from === 'uploads' ? [] : FOLDER_PICTURES;
    const at = Math.floor(Math.random() * (uploads.length + artworks.length));
    if (at < uploads.length) return uploads[at];
    const artwork = artworks[at - uploads.length];
    return artwork ? await copyArtwork(artwork.id, root) : null;
  } catch (err) {
    console.error('No picture for the new note:', err);
    return null;
  }
}

async function withPicture(content: string, root?: string): Promise<string> {
  if (getNewNotePicture() === 'off' || extractBannerPath(content)) return content;
  const picture = await pickPicture(root);
  return picture ? setBannerPath(content, picture) : content;
}

/** What a new note at `path` starts with: `content`, plus the user's auto
 *  attributes and a picture. */
export function newNoteContent(content: string, path: string, root?: string): Promise<string> {
  return withPicture(seedNewNoteContent(content, path), root);
}

/** The same for a note the server made from a template. What the template
 *  sets is kept. */
export async function finishTemplateNote(path: string, root?: string): Promise<void> {
  await seedAutoAttributesIntoNote(path, root);
  if (getNewNotePicture() === 'off') return;
  try {
    const { content, modified } = await getNote(path, root);
    const next = await withPicture(content, root);
    if (next !== content) await updateNote(path, { content: next, expected_modified: modified ?? undefined }, root);
  } catch (err) {
    console.error('No picture for the new note:', err);
  }
}
