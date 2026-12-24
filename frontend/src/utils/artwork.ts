/**
 * The artwork shipped with the app (FOLDER_PICTURES), used as a file of the
 * workspace: a note's banner is a path, and other apps should show it too.
 */
import { listAssets, uploadAsset } from '@api/client';

/** Where a shipped artwork is served. */
export function artworkUrl(id: string): string {
  return `/art/${id}.webp`;
}

/** Copies an artwork into the workspace and returns its path there. A copy
 *  made before is used again. */
export async function copyArtwork(id: string, root?: string): Promise<string> {
  const response = await fetch(artworkUrl(id));
  if (!response.ok) throw new Error('This picture could not be loaded');
  const data = await response.blob();
  const name = `${id}.webp`;
  const { assets } = await listAssets(root);
  const copy = assets.find((a) => a.name === name && a.size === data.size);
  if (copy) return copy.path;
  return (await uploadAsset(new File([data], name, { type: 'image/webp' }), root)).path;
}
