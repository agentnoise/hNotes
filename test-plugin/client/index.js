/**
 * hnotes Test Plugin — client module
 *
 * Demonstrates every hook the client-side plugin loader looks for:
 *   - registerSlashCommands()  — 3 commands that insert content
 *   - registerSettingsPanel()  — custom UI that round-trips through
 *                                GET/PUT /api/v1/plugins/<id>/settings
 *   - cleanup()                — removes event listeners on unload
 *
 * The slash commands also exercise the auto-prefixing the loader does
 * (`plugin:hnotes-test-plugin:stamp`, etc.) so collisions with built-in
 * commands are impossible.
 */

const PLUGIN_ID = 'hnotes-test-plugin';
const SETTINGS_URL = `/api/v1/plugins/${PLUGIN_ID}/settings`;

let panelCleanup = null;

export function registerSlashCommands() {
  return [
    {
      id: 'stamp',
      label: 'Test: stamp',
      description: 'Insert a hnotes-test-plugin marker',
      icon: '🧪',
      action: ({ editor, range }) => {
        const stamp = `[hnotes-test-plugin ${new Date().toISOString()}]`;
        editor.chain().focus().deleteRange(range).insertContent(stamp).run();
      },
    },
    {
      id: 'uuid',
      label: 'Test: UUID',
      description: 'Insert a random UUID',
      icon: '🆔',
      action: ({ editor, range }) => {
        const id = crypto.randomUUID();
        editor.chain().focus().deleteRange(range).insertContent(id).run();
      },
    },
    {
      id: 'duck',
      label: 'Test: duck',
      description: 'Insert a random duck',
      icon: '🦆',
      action: ({ editor, range }) => {
        const ducks = ['🦆', '🐤', '🐣', '🐥'];
        const duck = ducks[Math.floor(Math.random() * ducks.length)];
        editor.chain().focus().deleteRange(range).insertContent(duck).run();
      },
    },
  ];
}

export function registerSettingsPanel(container) {
  container.innerHTML = `
    <div class="hnotes-test-plugin-panel">
      <h4>Test Plugin — custom settings panel</h4>
      <p class="hint">
        This panel is rendered by the plugin's client JS via
        <code>registerSettingsPanel(container)</code>. It fetches settings
        from <code>${SETTINGS_URL}</code> on mount and writes back via PUT.
      </p>
      <label><span>Greeting</span><input type="text" data-key="greeting"></label>
      <label><span>Stamp count</span><input type="number" data-key="count"></label>
      <label class="row"><input type="checkbox" data-key="enabled"><span>Use exclamation marks</span></label>
      <label>
        <span>Output mode</span>
        <select data-key="mode">
          <option value="plain">plain</option>
          <option value="bold">bold</option>
          <option value="italic">italic</option>
        </select>
      </label>
      <div class="actions">
        <button type="button" data-action="save">Save</button>
        <button type="button" data-action="reload">Reload from server</button>
        <span class="status" aria-live="polite"></span>
      </div>
      <pre class="dump" aria-label="raw settings JSON"></pre>
    </div>
    <style>
      .hnotes-test-plugin-panel {
        display: flex; flex-direction: column; gap: 12px;
        font-family: inherit; font-size: 13px;
      }
      .hnotes-test-plugin-panel h4 { margin: 0; font-size: 14px; }
      .hnotes-test-plugin-panel .hint {
        margin: 0; font-size: 12px; color: var(--color-text-secondary, #6b7280); line-height: 1.5;
      }
      .hnotes-test-plugin-panel label { display: flex; flex-direction: column; gap: 4px; }
      .hnotes-test-plugin-panel label.row { flex-direction: row; align-items: center; gap: 8px; }
      .hnotes-test-plugin-panel input[type="text"],
      .hnotes-test-plugin-panel input[type="number"],
      .hnotes-test-plugin-panel select {
        padding: 6px 8px; border: 1px solid var(--color-border-primary, #e5e7eb);
        border-radius: 6px; font-size: 13px; background: var(--color-surface-primary, #fff);
        color: var(--color-text-primary, #374151);
      }
      .hnotes-test-plugin-panel .actions {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .hnotes-test-plugin-panel .actions button {
        padding: 6px 12px; font-size: 13px; border-radius: 6px;
        border: 1px solid var(--color-border-primary, #e5e7eb);
        background: var(--color-surface-primary, #fff); cursor: pointer;
      }
      .hnotes-test-plugin-panel .status { font-size: 12px; color: var(--color-text-secondary, #6b7280); }
      .hnotes-test-plugin-panel .dump {
        margin: 0; padding: 8px; font-size: 11px; line-height: 1.5;
        background: var(--color-surface-secondary, #f9fafb);
        border: 1px solid var(--color-border-primary, #e5e7eb);
        border-radius: 6px; max-height: 120px; overflow: auto;
      }
    </style>
  `;

  const inputs = Array.from(container.querySelectorAll('[data-key]'));
  const $status = container.querySelector('.status');
  const $dump = container.querySelector('.dump');
  const $save = container.querySelector('[data-action="save"]');
  const $reload = container.querySelector('[data-action="reload"]');

  function setStatus(text, kind = '') {
    $status.textContent = text;
    $status.dataset.kind = kind;
  }

  function readForm() {
    const out = {};
    for (const el of inputs) {
      const key = el.dataset.key;
      if (el.type === 'checkbox') {
        out[key] = String(el.checked);
      } else {
        out[key] = String(el.value);
      }
    }
    return out;
  }

  function applySettings(settings) {
    for (const el of inputs) {
      const key = el.dataset.key;
      const raw = settings?.[key];
      if (el.type === 'checkbox') {
        el.checked = raw === undefined ? false : String(raw) !== 'false';
      } else if (raw !== undefined) {
        el.value = String(raw);
      }
    }
    $dump.textContent = JSON.stringify(settings ?? {}, null, 2);
  }

  async function load() {
    setStatus('Loading…');
    try {
      const res = await fetch(SETTINGS_URL, { cache: 'no-store' });
      if (!res.ok) {
        setStatus(`Load failed (${res.status})`, 'error');
        return;
      }
      const data = await res.json();
      applySettings(data ?? {});
      setStatus('Loaded.');
    } catch (e) {
      setStatus(`Load error: ${e}`, 'error');
    }
  }

  async function save() {
    setStatus('Saving…');
    const settings = readForm();
    try {
      const res = await fetch(SETTINGS_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // Backend's UpdateSettingsRequest expects { settings: {...} } —
        // a bare {key: value} body would be rejected as 400.
        body: JSON.stringify({ settings }),
      });
      if (!res.ok) {
        setStatus(`Save failed (${res.status})`, 'error');
        return;
      }
      // The PUT response is { status: "ok" }, so reload from server to
      // pick up the canonical state.
      await load();
      setStatus('✓ Saved.');
    } catch (e) {
      setStatus(`Save error: ${e}`, 'error');
    }
  }

  $save.addEventListener('click', save);
  $reload.addEventListener('click', load);
  void load();

  panelCleanup = () => {
    $save.removeEventListener('click', save);
    $reload.removeEventListener('click', load);
  };
}

export function cleanup() {
  if (panelCleanup) {
    panelCleanup();
    panelCleanup = null;
  }
  console.log('[hnotes-test-plugin] cleanup() called');
}
