/**
 * Saving for a note edited outside the main editor (the daily note embedded
 * on the Today page). The main `noteEditor` store edits one note at a time,
 * so an embed keeps its own small saver:
 *
 *  - only real edits are saved (the caller passes the body on change), so
 *    showing a note never writes it;
 *  - frontmatter is kept out of the editor and put back on save;
 *  - saves are debounced and use the same optimistic-concurrency check as the
 *    main editor (`expected_modified`); a 409 becomes `conflict`;
 *  - a note that doesn't exist yet is created on the first save through the
 *    caller's `create` (e.g. `ensureDailyNote`), then re-read so later saves
 *    keep whatever frontmatter creation added.
 */
import { getNote, updateNote } from '@api/client';
import { stripFrontmatter, prependFrontmatter } from '@utils/frontmatter';

export type EmbedSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error';

export interface EmbeddedNoteSaverOptions {
  path: string;
  root?: string;
  /** Whether the note exists on disk. */
  exists: boolean;
  /** Raw frontmatter of the loaded note (with `---` lines), or null. */
  frontmatter: string | null;
  /** `modified` from the load, for OCC. */
  modified: number | null;
  /** Create the note with `body`; returns its path, or null on failure. */
  create: (body: string) => Promise<string | null>;
  onStatus?: (status: EmbedSaveStatus) => void;
  /** Called after each successful save or create. */
  onSaved?: () => void;
  delayMs?: number;
}

export interface EmbeddedNoteSaver {
  /** The editor's body changed (a real edit). */
  change(body: string): void;
  /** Save now if anything is pending. */
  flush(): Promise<void>;
  getStatus(): EmbedSaveStatus;
}

export const EMBED_SAVE_DELAY_MS = 800;

export function createEmbeddedNoteSaver(opts: EmbeddedNoteSaverOptions): EmbeddedNoteSaver {
  let exists = opts.exists;
  let frontmatter = opts.frontmatter;
  let modified = opts.modified;
  let pendingBody: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let status: EmbedSaveStatus = 'idle';

  function setStatus(s: EmbedSaveStatus): void {
    status = s;
    opts.onStatus?.(s);
  }

  async function saveOnce(body: string): Promise<void> {
    if (!exists) {
      const created = await opts.create(body);
      if (!created) throw new Error('create failed');
      exists = true;
      // Creation may add frontmatter (auto-attributes) or come from a
      // template: re-read so later saves keep it.
      const fresh = await getNote(opts.path, opts.root);
      frontmatter = stripFrontmatter(fresh.content).raw;
      modified = fresh.modified;
      return;
    }
    const content = frontmatter ? prependFrontmatter(frontmatter, body) : body;
    const data: { content: string; expected_modified?: number } = { content };
    if (modified !== null) data.expected_modified = modified;
    const result = await updateNote(opts.path, data, opts.root);
    modified = result.modified;
  }

  async function run(): Promise<void> {
    while (pendingBody !== null && status !== 'conflict') {
      const body = pendingBody;
      pendingBody = null;
      setStatus('saving');
      try {
        await saveOnce(body);
        opts.onSaved?.();
        if (pendingBody === null) setStatus('saved');
      } catch (err) {
        const code = (err as { status?: number })?.status;
        setStatus(code === 409 ? 'conflict' : 'error');
        if (code !== 409 && pendingBody === null) pendingBody = body; // retry on next change/flush
        return;
      }
    }
  }

  function start(): Promise<void> {
    if (!inFlight) {
      inFlight = run().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  return {
    change(body: string): void {
      if (status === 'conflict') return;
      pendingBody = body;
      setStatus('pending');
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void start();
      }, opts.delayMs ?? EMBED_SAVE_DELAY_MS);
    },
    async flush(): Promise<void> {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (inFlight) await inFlight;
      if (pendingBody !== null) await start();
    },
    getStatus: () => status,
  };
}
