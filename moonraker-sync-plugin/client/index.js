/**
 * moonraker-sync-plugin — client module.
 *
 * Implements `registerSettingsPanel(container)` for the hnotes plugin client
 * loader (see frontend/src/utils/pluginLoader.ts). The settings system only
 * supports scalar string/number/boolean/select fields out of the box, but the
 * Moonraker integration needs a list of printer objects — so we render our
 * own form and serialize the list into the `printers_json` string setting.
 *
 * hnotes §79: the plugin is enabled and configured per workspace. The panel
 * is given `ctx.root` (the workspace it configures) and sends it as `?root=`.
 * Saves go to `PUT /api/v1/plugins/moonraker-sync/settings?root=…` with
 *   { settings: { db_path, printers_json, first_run_limit },
 *     secrets: { "printer_key:<id>": "<key>" | null } }
 * API keys are secrets: kept on the server, never in the workspace or git,
 * and never sent back (the panel only learns which printers have one).
 * `Sync now` triggers `POST /api/v1/plugins/moonraker-sync/poll?root=…`,
 * which syncs with the saved settings without waiting for the 60s tick.
 */

const PLUGIN_ID = 'moonraker-sync';
const KEY_PREFIX = 'printer_key:';

let panelCleanup = null;

export function registerSettingsPanel(container, ctx) {
  const root = (ctx && ctx.root) || '';
  const q = root ? `?root=${encodeURIComponent(root)}` : '';
  const DETAIL_URL = `/api/v1/plugins/${PLUGIN_ID}${q}`;
  const SETTINGS_URL = `/api/v1/plugins/${PLUGIN_ID}/settings${q}`;
  const POLL_URL = `/api/v1/plugins/${PLUGIN_ID}/poll${q}`;

  container.innerHTML = `
    <div class="moonraker-panel">
      <h4>Moonraker Print Sync</h4>
      <p class="hint">
        Polls each Moonraker server every 60s and writes finished prints
        into <code>&lt;db_path&gt;.hnotesdb</code> in this workspace. API keys
        are kept on the server, never in the workspace or git.
      </p>

      <label>
        <span>Database path (relative, no extension)</span>
        <input type="text" data-key="db_path"
               placeholder="print-history">
      </label>

      <fieldset class="printers">
        <legend>Printers</legend>
        <div class="printer-list" aria-label="Printer list"></div>
        <button type="button" data-action="add-printer">+ Add printer</button>
      </fieldset>

      <label>
        <span>First-run historical import (0 = bookmark only)</span>
        <input type="number" min="0" step="1" data-key="first_run_limit"
               placeholder="0">
      </label>

      <div class="actions">
        <button type="button" data-action="save" class="primary">Save</button>
        <button type="button" data-action="sync">Sync now</button>
        <span class="status" aria-live="polite"></span>
      </div>
    </div>
    <style>
      .moonraker-panel {
        display: flex; flex-direction: column; gap: 12px;
        font-family: inherit; font-size: 13px;
        /* Pin the root text color to the theme so every descendant — headings,
           legends, label spans, the buttons we don't explicitly color — picks
           up the active theme instead of falling through to the user-agent
           default (which renders black on dark backgrounds). */
        color: var(--color-text-primary, #374151);
      }
      .moonraker-panel h4 { margin: 0; font-size: 14px; }
      .moonraker-panel .hint {
        margin: 0; font-size: 12px; line-height: 1.5;
        color: var(--color-text-secondary, #6b7280);
      }
      .moonraker-panel code {
        font-family: var(--font-mono); font-size: 11px;
        background: var(--color-surface-tertiary, #f3f4f6);
        padding: 1px 4px; border-radius: 3px;
      }
      .moonraker-panel > label {
        display: flex; flex-direction: column; gap: 4px;
      }
      /* Match every input type the panel uses (text, password, number).
         User-agent input styling ignores parent color inheritance, so we
         set it explicitly. */
      .moonraker-panel input[type="text"],
      .moonraker-panel input[type="password"],
      .moonraker-panel input[type="number"] {
        padding: 6px 8px; font-size: 13px;
        border: 1px solid var(--color-border-primary, #e5e7eb);
        border-radius: 6px;
        background: var(--color-surface-primary, #fff);
        color: var(--color-text-primary, #374151);
      }
      .moonraker-panel fieldset.printers {
        border: 1px solid var(--color-border-primary, #e5e7eb);
        border-radius: 6px; padding: 8px 12px 12px 12px;
        display: flex; flex-direction: column; gap: 8px;
      }
      .moonraker-panel fieldset legend {
        font-weight: 600; padding: 0 4px; font-size: 12px;
      }
      .printer-list { display: flex; flex-direction: column; gap: 8px; }
      .printer-card {
        border: 1px solid var(--color-border-primary, #e5e7eb);
        border-radius: 6px; padding: 8px;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px 12px;
        background: var(--color-surface-secondary, #f9fafb);
      }
      .printer-card .full { grid-column: 1 / -1; }
      .printer-card label {
        display: flex; flex-direction: column; gap: 2px; font-size: 12px;
      }
      .printer-card label span {
        color: var(--color-text-secondary, #6b7280);
      }
      .printer-card .row {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .printer-card .row button {
        font-size: 12px; padding: 4px 8px; border-radius: 4px;
        border: 1px solid var(--color-border-primary, #e5e7eb);
        background: var(--color-surface-primary, #fff); cursor: pointer;
        color: var(--color-text-primary, #374151);
      }
      .printer-card .row .test-result {
        font-size: 11px;
        color: var(--color-text-secondary, #6b7280);
      }
      .printer-card .row .test-result.ok { color: var(--color-success, #16a34a); }
      .printer-card .row .test-result.error { color: var(--color-danger, #dc2626); }
      .printer-card .delete {
        color: var(--color-danger, #dc2626);
      }
      .moonraker-panel .actions {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .moonraker-panel .actions button {
        padding: 6px 12px; font-size: 13px; border-radius: 6px;
        border: 1px solid var(--color-border-primary, #e5e7eb);
        background: var(--color-surface-primary, #fff); cursor: pointer;
      }
      /* Secondary action button (Sync now). The primary button below sets
         its own color: #fff against the brand background; everything else
         tracks the theme so the label stays readable in dark mode. */
      .moonraker-panel .actions button:not(.primary) {
        color: var(--color-text-primary, #374151);
      }
      .moonraker-panel .actions button.primary {
        background: var(--color-primary, #2563eb);
        color: #fff; border-color: var(--color-primary, #2563eb);
      }
      .moonraker-panel .actions .status {
        font-size: 12px; color: var(--color-text-secondary, #6b7280);
      }
    </style>
  `;

  const $dbPath = container.querySelector('[data-key="db_path"]');
  const $firstRunLimit = container.querySelector('[data-key="first_run_limit"]');
  const $list = container.querySelector('.printer-list');
  const $addBtn = container.querySelector('[data-action="add-printer"]');
  const $saveBtn = container.querySelector('[data-action="save"]');
  const $syncBtn = container.querySelector('[data-action="sync"]');
  const $status = container.querySelector('.status');

  /** Local printer model — mirrored to/from `printers_json` setting.
   *  `api_key` here is only a key typed in this panel (or one left inside an
   *  older `printers_json`); saved keys stay on the server. */
  let printers = [];
  /** Ids of printers with a saved key (from the server's `secrets_set`). */
  let savedKeys = new Set();

  function setStatus(text, kind = '') {
    $status.textContent = text;
    $status.dataset.kind = kind;
  }

  /**
   * Build a short opaque ID. `crypto.randomUUID()` is gated to secure
   * contexts, and hnotes is often served over plain HTTP on a LAN IP —
   * use `getRandomValues` which has no such restriction.
   */
  function randomId() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let out = '';
    for (const b of bytes) out += b.toString(16).padStart(2, '0');
    return out;
  }

  function renderPrinters() {
    $list.innerHTML = '';
    if (printers.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = 'No printers yet. Add one to start syncing.';
      empty.style.color = 'var(--color-text-secondary, #6b7280)';
      empty.style.fontSize = '12px';
      empty.style.margin = '0';
      $list.appendChild(empty);
      return;
    }
    for (const printer of printers) {
      $list.appendChild(buildPrinterCard(printer));
    }
  }

  function buildPrinterCard(printer) {
    const card = document.createElement('div');
    card.className = 'printer-card';
    card.dataset.id = printer.id;

    card.innerHTML = `
      <label>
        <span>Name</span>
        <input type="text" data-field="name" placeholder="Voron 2.4">
      </label>
      <label>
        <span>Moonraker URL</span>
        <input type="text" data-field="url" placeholder="http://192.168.1.50:7125">
      </label>
      <label class="full">
        <span>API key (optional)</span>
        <input type="password" data-field="api_key" autocomplete="off">
      </label>
      <div class="row full">
        <button type="button" data-action="test">Test connection</button>
        <span class="test-result"></span>
        <button type="button" data-action="delete" class="delete">Delete</button>
      </div>
    `;

    const $name = card.querySelector('[data-field="name"]');
    const $url = card.querySelector('[data-field="url"]');
    const $key = card.querySelector('[data-field="api_key"]');
    const $test = card.querySelector('[data-action="test"]');
    const $del = card.querySelector('[data-action="delete"]');
    const $result = card.querySelector('.test-result');

    $name.value = printer.name ?? '';
    $url.value = printer.url ?? '';
    $key.value = printer.api_key ?? '';
    $key.placeholder = savedKeys.has(printer.id)
      ? 'Saved (type to replace)'
      : 'Token if [authorization] is enabled';

    function sync() {
      printer.name = $name.value;
      printer.url = $url.value;
      printer.api_key = $key.value;
    }

    $name.addEventListener('input', sync);
    $url.addEventListener('input', sync);
    $key.addEventListener('input', sync);

    $test.addEventListener('click', async () => {
      sync();
      const url = (printer.url || '').replace(/\/+$/, '');
      if (!url) {
        $result.textContent = 'URL required';
        $result.className = 'test-result error';
        return;
      }
      $result.textContent = '…';
      $result.className = 'test-result';
      try {
        const headers = {};
        if (printer.api_key) {
          headers['Authorization'] = `Token ${printer.api_key}`;
        }
        // Note: this fetch goes browser → Moonraker directly, bypassing
        // the backend SSRF guard. Works because the user is on the same
        // LAN as Moonraker.
        const res = await fetch(`${url}/server/info`, {
          method: 'GET',
          headers,
          cache: 'no-store',
        });
        if (res.ok) {
          $result.textContent = '✓ Reachable';
          $result.className = 'test-result ok';
        } else {
          $result.textContent = `HTTP ${res.status}`;
          $result.className = 'test-result error';
        }
      } catch (err) {
        $result.textContent = `Unreachable: ${err.message ?? err}`;
        $result.className = 'test-result error';
      }
    });

    $del.addEventListener('click', () => {
      if (!window.confirm(`Delete printer "${printer.name || printer.id}"?`)) {
        return;
      }
      printers = printers.filter((p) => p.id !== printer.id);
      renderPrinters();
    });

    return card;
  }

  function addPrinter() {
    printers.push({
      id: randomId(),
      name: '',
      url: '',
      api_key: '',
    });
    renderPrinters();
  }

  function applySettings(settings, secretsSet) {
    savedKeys = new Set(
      (secretsSet || []).filter((k) => k.startsWith(KEY_PREFIX)).map((k) => k.slice(KEY_PREFIX.length)),
    );
    $dbPath.value = settings.db_path ?? 'print-history';
    $firstRunLimit.value = settings.first_run_limit ?? '0';
    try {
      const parsed = JSON.parse(settings.printers_json || '[]');
      printers = Array.isArray(parsed) ? parsed : [];
    } catch {
      printers = [];
    }
    // Make sure every printer has an id (older configs might lack one).
    for (const p of printers) {
      if (!p.id) p.id = randomId();
    }
    renderPrinters();
  }

  function collectSettings() {
    const rawLimit = ($firstRunLimit.value ?? '').trim();
    return {
      db_path: $dbPath.value.trim() || 'print-history',
      // Keys are not part of printers_json; they go to `secrets`.
      printers_json: JSON.stringify(
        printers.map((p) => ({
          id: p.id,
          name: (p.name || '').trim(),
          url: (p.url || '').trim().replace(/\/+$/, ''),
        })),
      ),
      first_run_limit: rawLimit === '' ? '0' : rawLimit,
    };
  }

  /** Typed keys to save, and saved keys of deleted printers to clear. */
  function collectSecrets() {
    const secrets = {};
    const ids = new Set(printers.map((p) => p.id));
    for (const p of printers) {
      const key = (p.api_key || '').trim();
      if (key) secrets[KEY_PREFIX + p.id] = key;
    }
    for (const id of savedKeys) {
      if (!ids.has(id)) secrets[KEY_PREFIX + id] = null;
    }
    return secrets;
  }

  async function load() {
    setStatus('Loading…');
    try {
      const res = await fetch(DETAIL_URL, { cache: 'no-store' });
      if (!res.ok) {
        setStatus(`Load failed (${res.status})`, 'error');
        return;
      }
      const data = await res.json();
      applySettings(data?.settings ?? {}, data?.secrets_set ?? []);
      setStatus('');
    } catch (err) {
      setStatus(`Load error: ${err.message ?? err}`, 'error');
    }
  }

  async function save() {
    setStatus('Saving…');
    try {
      const settings = collectSettings();
      const secrets = collectSecrets();
      const res = await fetch(SETTINGS_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings, secrets }),
        cache: 'no-store',
      });
      if (!res.ok) {
        setStatus(`Save failed (${res.status})`, 'error');
        return;
      }
      // Typed keys are now saved: clear them and refresh which are set.
      await load();
      setStatus('✓ Saved');
    } catch (err) {
      setStatus(`Save error: ${err.message ?? err}`, 'error');
    }
  }

  async function syncNow() {
    setStatus('Syncing…');
    try {
      // Syncs with the saved settings (save first after editing).
      const res = await fetch(POLL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        cache: 'no-store',
      });
      if (!res.ok) {
        setStatus(`Sync failed (${res.status})`, 'error');
        return;
      }
      const body = await res.text();
      setStatus(body || '✓ Sync triggered');
    } catch (err) {
      setStatus(`Sync error: ${err.message ?? err}`, 'error');
    }
  }

  $addBtn.addEventListener('click', addPrinter);
  $saveBtn.addEventListener('click', save);
  $syncBtn.addEventListener('click', syncNow);
  void load();

  panelCleanup = () => {
    $addBtn.removeEventListener('click', addPrinter);
    $saveBtn.removeEventListener('click', save);
    $syncBtn.removeEventListener('click', syncNow);
  };
}

export function cleanup() {
  if (panelCleanup) {
    panelCleanup();
    panelCleanup = null;
  }
}
