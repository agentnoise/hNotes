<script lang="ts">
  /**
   * Settings → Web Clipper (§83): how pages clipped with the browser
   * extension become notes in this workspace (`web-clipper` config doc,
   * `@stores/clipperPrefs.svelte`), and what to type into the extension.
   */
  import {
    getClipperPrefs,
    setClipperPrefs,
    cleanTags,
    DEFAULT_FILENAME_TEMPLATE,
  } from '@stores/clipperPrefs.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { showToast } from '@stores/toast.svelte';

  const prefs = $derived(getClipperPrefs());
  const ws = $derived(getActiveWorkspace());
  const serverUrl = typeof window !== 'undefined' ? window.location.origin : '';

  /** What a clip of a sample page would be called. */
  const sample = $derived.by(() => {
    const date = new Date().toISOString().slice(0, 10);
    const name = prefs.filenameTemplate
      .replaceAll('{date}', date)
      .replaceAll('{datetime}', `${date}T09-30-00Z`)
      .replaceAll('{slug}', 'how-to-sharpen-a-chisel')
      .replaceAll('{domain}', 'example.com')
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\.md$/, '');
    return `${prefs.folder ? `${prefs.folder}/` : ''}${name}.md`;
  });

  async function copy(text: string, what: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${what} copied`);
    } catch {
      showToast('Failed to copy to clipboard');
    }
  }
</script>

<div class="clipper-section">
  <h3 class="section-heading">Web Clipper</h3>
  <p class="pref-helper">
    The hnotes Web Clipper browser extension saves web pages as notes. These settings are for
    this workspace.
  </p>

  <label class="pref-field">
    <span class="pref-label">Folder</span>
    <input
      class="form-input"
      value={prefs.folder}
      placeholder="Workspace root"
      onchange={(e) => setClipperPrefs({ folder: e.currentTarget.value })}
    />
    <span class="pref-note">Used when the extension doesn't name a subfolder.</span>
  </label>

  <label class="pref-field">
    <span class="pref-label">File name</span>
    <input
      class="form-input"
      value={prefs.filenameTemplate}
      placeholder={DEFAULT_FILENAME_TEMPLATE}
      onchange={(e) => setClipperPrefs({ filenameTemplate: e.currentTarget.value })}
    />
    <span class="pref-note">
      <code>{'{date}'}</code>, <code>{'{datetime}'}</code>, <code>{'{slug}'}</code> (from the
      title), <code>{'{domain}'}</code>. For example: {sample}
    </span>
  </label>

  <label class="pref-field">
    <span class="pref-label">Tags</span>
    <input
      class="form-input"
      value={prefs.defaultTags.join(', ')}
      placeholder="e.g. web, read-later"
      onchange={(e) => setClipperPrefs({ defaultTags: cleanTags(e.currentTarget.value) })}
    />
    <span class="pref-note">Added to every clip, as well as tags typed in the extension.</span>
  </label>

  <label class="pref-check">
    <input type="checkbox" checked={prefs.addUrl} onchange={(e) => setClipperPrefs({ addUrl: e.currentTarget.checked })} />
    Add the page's address (<code>url</code>)
  </label>
  <label class="pref-check">
    <input
      type="checkbox"
      checked={prefs.addClippedAt}
      onchange={(e) => setClipperPrefs({ addClippedAt: e.currentTarget.checked })}
    />
    Add when it was clipped (<code>clipped_at</code>)
  </label>
  <label class="pref-check">
    <input
      type="checkbox"
      checked={prefs.quoteSelection}
      onchange={(e) => setClipperPrefs({ quoteSelection: e.currentTarget.checked })}
    />
    Put selected text as a quote above the page
  </label>

  <h4 class="sub-heading">Set up the extension</h4>
  <p class="pref-helper">In the extension's options, enter:</p>
  <dl class="setup">
    <dt>Server</dt>
    <dd>
      <code>{serverUrl}</code>
      <button type="button" class="btn-cancel copy" onclick={() => copy(serverUrl, 'Server address')}>Copy</button>
    </dd>
    <dt>API key</dt>
    <dd>A key with Read + Write access, from Settings → API Keys.</dd>
    <dt>Workspace</dt>
    <dd>{ws ? `Pick "${ws.name}" from the list.` : 'Pick this workspace from the list.'}</dd>
  </dl>
</div>

<style>
  .section-heading {
    font-family: var(--font-disp);
    font-size: 22px;
    font-weight: 600;
    color: var(--color-text-heading);
    margin: 0 0 12px;
  }

  .pref-helper {
    margin: 0 0 20px;
    font-size: 13px;
    line-height: 1.5;
    color: var(--color-text-secondary);
  }

  .pref-field {
    display: grid;
    grid-template-columns: 130px 1fr;
    gap: 6px 16px;
    align-items: center;
    margin-bottom: 18px;
  }

  .pref-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .pref-note {
    grid-column: 2;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }

  .pref-check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px 146px;
    font-size: 13px;
    color: var(--color-text-primary);
  }

  .sub-heading {
    margin: 28px 0 6px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  .setup {
    display: grid;
    grid-template-columns: 130px 1fr;
    gap: 10px 16px;
    margin: 0;
    font-size: 13px;
  }

  .setup dt {
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .setup dd {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--color-text-secondary);
  }

  .copy {
    padding: 2px 10px;
    font-size: 12px;
  }
</style>
