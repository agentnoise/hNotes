/**
 * Opens the main screens of the built app in a real browser, in the Classic
 * and Notebook layouts, and fails on script errors, blocked resources, a
 * screen that didn't draw, or a page wider than the window.
 *
 *   npm run build && cargo build --manifest-path ../Cargo.toml
 *   npm run test:browser            (add `-- --shots DIR` to save pictures)
 *
 * Every look gets its own hnotes server with a throwaway workspace in the
 * system's temp folder, so nothing touches real notes. The page is served with
 * the Content-Security-Policy from nginx.conf, as in production.
 *
 * Needs Chromium: `npx playwright-core install chromium`, or set
 * HNOTES_TEST_BROWSER to a Chrome or Chromium program.
 */
/* global process */
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const dist = path.resolve(process.env.HNOTES_TEST_DIST ?? path.join(here, '../dist'));
const backend = path.resolve(
  process.env.HNOTES_TEST_BACKEND ?? path.join(here, '../../target/debug/hnotes-backend'),
);
const shotsArg = process.argv.indexOf('--shots');
const shots = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : null;
if (shots) mkdirSync(shots, { recursive: true });

for (const needed of [path.join(dist, 'index.html'), backend]) {
  if (!existsSync(needed)) {
    console.error(`Missing ${needed}. Build the frontend and the backend first.`);
    process.exit(1);
  }
}

const csp = readFileSync(path.join(here, '../nginx.conf'), 'utf8').match(
  /Content-Security-Policy "([^"]+)"/,
)[1];

const LOOKS = [
  { name: 'classic', theme: 'concrete-mahogany', storage: { 'hnotes-theme-mode': 'concrete-mahogany' } },
  {
    name: 'classic-night',
    theme: 'almanac-night',
    storage: { 'hnotes-theme-mode': 'almanac-night' },
  },
  {
    name: 'notebook-light',
    theme: 'notebook-light',
    storage: { 'hnotes-layout': 'notebook', 'hnotes-notebook-color': 'light' },
  },
  {
    name: 'notebook-dark',
    theme: 'notebook-dark',
    storage: { 'hnotes-layout': 'notebook', 'hnotes-notebook-color': 'dark' },
  },
];

const NOTE = `---
tags: [electronics, learning]
Status: Reading
---
Copper bends more easily once it has been heated. See [[Garden log]] and [the makers](https://example.com).

## What to try

- [ ] Anneal the tube
- [x] Order more flux

> [!tip] Keep it wet
> Quench straight away.

| Part | Count |
| --- | --- |
| Tube | 3 |
| Elbow | 7 |

> The metal remembers.

\`\`\`js
const bend = 90;
\`\`\`
`;

/** What each screen must show before it counts as drawn. */
const SCREENS = [
  { name: 'today', url: '/today', see: ':text("Recently changed")' },
  { name: 'journal', url: '/journal', see: 'h1:has-text("Journal")' },
  { name: 'note', url: '/notes/Learning/Copper.md', see: '.ProseMirror :text("Anneal the tube")' },
  { name: 'folder', url: '/notes/Learning/.Learning.md', see: 'text=Things worth keeping' },
  { name: 'database', url: '/databases/parts', see: 'text=Elbow joint' },
  { name: 'whiteboard', url: '/whiteboards/board.whiteboard', see: 'canvas' },
  { name: 'handwriting', url: '/written-notes/pages.wnote', see: 'canvas' },
  { name: 'trash', url: '/trash', see: '.trash-title' },
  { name: 'settings', url: '/today', see: '.settings-modal .appearance-section', open: openAppearance },
  { name: 'phone', url: '/notes/Learning/Copper.md', see: '.ProseMirror table', width: 390 },
];

async function openAppearance(page) {
  await page.locator('button:has-text("Settings"), button[aria-label*="Settings" i]').first().click();
  await page.locator('.settings-modal button:has-text("Appearance")').first().click();
}

/** Clicks through Settings: to Notebook, dark, a reload, and back again. */
async function checkSwitching(browser, origin, cookie) {
  const problems = [];
  const [name, value] = cookie.split('=');
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addCookies([{ name, value, url: origin }]);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`switching: script error: ${e.message}`));
  const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const expect = async (what, wanted) => {
    const got = await theme();
    if (got !== wanted) problems.push(`switching: ${what} shows ${got}, not ${wanted}`);
  };
  const pick = (label) => page.locator(`.settings-modal .scope-option:has-text("${label}")`).click();
  try {
    await page.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    await openAppearance(page);
    await page.locator('.settings-modal .theme-option:has-text("Peaches")').click();
    await expect('Peaches', 'peaches');
    await pick('Notebook');
    await pick('Dark');
    await expect('Notebook, dark', 'notebook-dark');
    if (await page.locator('.settings-modal .theme-option').count()) {
      problems.push('switching: Classic themes are still offered in Notebook');
    }
    await page.reload({ waitUntil: 'networkidle' });
    await expect('Notebook after a reload', 'notebook-dark');
    await openAppearance(page);
    await pick('Classic');
    await expect('Classic again', 'peaches');
  } catch (e) {
    problems.push(`switching: ${e.message.split('\n')[0]}`);
  }
  await context.close();
  return problems;
}

function freePort() {
  return new Promise((done) => {
    const s = createTcpServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
}

async function startBackend(dir) {
  const port = await freePort();
  const child = spawn(backend, [], {
    cwd: dir,
    env: { ...process.env, HNOTES_PORT: String(port), HNOTES_DATA_DIR: path.join(dir, 'data'), HNOTES_REGISTRY_URL: '' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}/api/v1`;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/workspaces`)).status < 500) return { child, port, base };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error('The backend did not start');
}

/** Sets a PIN on the new server and returns the session cookie. */
async function signIn(base) {
  const res = await fetch(`${base}/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'browser-test' }),
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  if (!res.ok || !cookie) throw new Error(`Setting the PIN failed: ${res.status}`);
  return cookie;
}

async function fillWorkspace(base, dir, cookie) {
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const root = path.join(dir, 'notes');
  mkdirSync(root);
  const ws = await call('POST', '/workspaces', { name: 'Test', root_path: root, initialize: true, starter_folders: true });
  await call('PUT', '/workspaces/active', { workspace_id: ws.id });
  const at = `?root=${encodeURIComponent(root)}`;
  await call('POST', `/notes${at}`, { path: 'Learning/Copper.md', content: NOTE });
  await call('PUT', `/notes/Learning/.Learning.md${at}`, { content: 'Things worth keeping.\n' });
  await call('POST', `/notes${at}`, { path: 'Learning/Garden log.md', content: 'Beans are up.\n' });
  const db = await call('POST', `/databases${at}`, {
    name: 'Parts',
    columns: [
      { name: 'Name', type: 'text' },
      { name: 'Status', type: 'select', options: ['To buy', 'Bought'] },
      { name: 'Done', type: 'checkbox' },
    ],
  });
  const [name, status, done] = db.schema.columns.map((c) => c.id);
  for (const [n, s, d] of [['Elbow joint', 'To buy', false], ['Flux', 'Bought', true]]) {
    await call('POST', `/databases/${db.path}/rows${at}`, { fields: { [name]: n, [status]: s, [done]: d } });
  }
  await call('POST', `/whiteboards${at}`, { name: 'Board' });
  await call('POST', `/written-notes${at}`, { name: 'Pages' });
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

/** Serves the built app like nginx does: files, else index.html, plus the API. */
function serveApp(apiPort) {
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (pathname.startsWith('/api/')) {
      const up = httpRequest(
        { host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: req.headers },
        (r) => {
          res.writeHead(r.statusCode, r.headers);
          r.pipe(res);
        },
      );
      up.on('error', () => res.destroy());
      req.pipe(up);
      return;
    }
    let file = path.join(dist, pathname);
    if (!file.startsWith(dist) || !path.extname(file) || !existsSync(file)) file = path.join(dist, 'index.html');
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': csp,
    });
    res.end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function checkLook(browser, look) {
  const problems = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'hnotes-browser-test-'));
  let api = null;
  let web = null;
  try {
    api = await startBackend(dir);
    const cookie = await signIn(api.base);
    await fillWorkspace(api.base, dir, cookie);
    web = await serveApp(api.port);
    const origin = `http://127.0.0.1:${web.address().port}`;

    for (const screen of SCREENS) {
      const context = await browser.newContext({
        viewport: { width: screen.width ?? 1280, height: 860 },
        reducedMotion: 'reduce',
      });
      const [name, value] = cookie.split('=');
      await context.addCookies([{ name, value, url: origin }]);
      await context.addInitScript((storage) => {
        for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
        // The theme at the very start of the body: before the app has run.
        new MutationObserver((_, o) => {
          if (!document.body) return;
          window.__firstTheme = document.documentElement.getAttribute('data-theme');
          o.disconnect();
        }).observe(document, { childList: true, subtree: true });
      }, look.storage);
      const page = await context.newPage();
      const fail = (what) => problems.push(`${look.name} / ${screen.name}: ${what}`);
      page.on('pageerror', (e) => fail(`script error: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) fail(`console: ${m.text()}`);
      });
      page.on('response', (r) => {
        if (r.status() >= 500) fail(`${r.status()} from ${r.url()}`);
      });
      try {
        await page.goto(origin + screen.url, { waitUntil: 'networkidle' });
        if (screen.open) await screen.open(page);
        await page.locator(screen.see).first().waitFor({ state: 'visible', timeout: 8000 });
        await page.evaluate(async () => {
          await document.fonts.ready;
          // Let panels finish fading in; ignore spinners, which never finish.
          const ends = document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity);
          await Promise.allSettled(ends.map((a) => a.finished));
        });
        const seen = await page.evaluate(() => ({
          first: window.__firstTheme,
          theme: document.documentElement.getAttribute('data-theme'),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')),
          background: getComputedStyle(document.body).backgroundColor,
        }));
        if (seen.first !== look.theme) fail(`first paint used ${seen.first}, not ${look.theme}`);
        if (seen.theme !== look.theme) fail(`shows ${seen.theme}, not ${look.theme}`);
        if (seen.overflow > 0) fail(`page is ${seen.overflow}px wider than the window`);
        const notebook = look.name.startsWith('notebook');
        if (notebook !== seen.fonts.some((f) => f.startsWith('Alegreya'))) {
          fail(`typefaces loaded: ${[...new Set(seen.fonts)].join(', ')}`);
        }
        if (shots) await page.screenshot({ path: path.join(shots, `${look.name}-${screen.name}.png`) });
      } catch (e) {
        fail(e.message.split('\n')[0]);
        if (shots) await page.screenshot({ path: path.join(shots, `${look.name}-${screen.name}-failed.png`) }).catch(() => {});
      }
      await context.close();
    }
    if (look.name === 'classic') problems.push(...(await checkSwitching(browser, origin, cookie)));
  } finally {
    web?.closeAllConnections();
    web?.close();
    if (api) {
      const gone = new Promise((r) => api.child.once('exit', r));
      api.child.kill();
      await gone;
    }
    rmSync(dir, { recursive: true, force: true });
  }
  return problems;
}

const only = process.env.HNOTES_TEST_LOOKS?.split(',');
const looks = LOOKS.filter((l) => !only || only.includes(l.name));
const browser = await chromium.launch({ executablePath: process.env.HNOTES_TEST_BROWSER || undefined });
try {
  // Each look cleans up after itself, so let all finish even if one breaks.
  const results = await Promise.allSettled(looks.map((l) => checkLook(browser, l)));
  const problems = results.flatMap((r, i) =>
    r.status === 'fulfilled' ? r.value : [`${looks[i].name}: ${r.reason?.message ?? r.reason}`],
  );
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(`${looks.length} looks × ${SCREENS.length} screens, ${problems.length} problems`);
  process.exitCode = problems.length ? 1 : 0;
} finally {
  await browser.close();
}
