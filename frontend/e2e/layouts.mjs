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
/* global process, Buffer */
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/** Long enough to jump around in, with a diagram and a picture. */
const LAMP = `---
tags: [electronics, wood]
---
Everything runs from one supply, so a short in the base can't reach the arm.

## Parts

${'A walnut blank, a brass tube and a driver from the drawer. '.repeat(12)}

## Circuit

\`\`\`mermaid
flowchart LR
  Supply --> Fuse --> Switch --> Driver --> LED
\`\`\`

### The dimmer

${'The knob turns the driver down without a flicker. '.repeat(14)}

![A windmill](.assets/windmill.png)

## Bending the arm

${'Filling the tube with sand fixed the kink. '.repeat(20)}

## Finish

Oil, twice.
`;

/** Answers and a picture in the margin, two of them beside short paragraphs. */
const TRAIL = `Two kingfishers by the bridge, both upstream of the fallen ash. Frost on the boards, none in the reeds.

> [!chat]
> You last wrote about kingfishers here on March 8, at the same bridge.

The ferns on the north bank are still green.

> [!chat] Which fern is this, with a small ear at the base of each leaflet?
> An evergreen fern with eared leaflets may be **Christmas fern**. Check for scales on the stalk.

Smooth stalk, leathery, each leaflet with a small ear at the base.

![The second weir](.assets/windmill.png)<!--hnote-img:alignment=margin-->

## Next time

Bring the hand lens and go as far as the second weir.
`;

/** A 40 by 20 picture, one color. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAIAAABwJOjsAAAAKUlEQVR42u3NMQEAAAgDoGn/zprBwwMK0EzeqVqtVqvVarVarVar1Wr1XwudoAEnXcxFIwAAAABJRU5ErkJggg==',
  'base64',
);

/** A PDF with a line of text on each page. */
function makePdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
  ];
  pages.forEach((text, i) => {
    const stream = `BT /F1 20 Tf 60 520 Td (${text}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 440 600] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((body, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const table = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${out}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
}

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = new Date();
/** The 15th of last month: a day that is always in the past. */
const DAY = dayKey(new Date(TODAY.getFullYear(), TODAY.getMonth() - 1, 15));

const BOOKS = '/databases/Learning/Reading/reading-list';
const PDF = '/pdfs/Learning/Reading/Buck converters.pdf';

/** Settings: a window in Classic, pages in Notebook. */
const SETTINGS = ':is(.settings-modal, .insert)';

/** What each screen must show before it counts as drawn. */
const SCREENS = [
  { name: 'today', url: '/today', see: ':text("Recently changed")' },
  { name: 'journal', url: '/journal', see: 'h1:has-text("Journal")' },
  { name: 'note', url: '/notes/Learning/Copper.md', see: '.ProseMirror :text("Anneal the tube")' },
  { name: 'folder', url: '/notes/Learning/.Learning.md', see: 'text=Things worth keeping' },
  { name: 'database', url: '/databases/parts', see: 'text=Elbow joint' },
  { name: 'kanban', url: BOOKS, see: '.kanban-card:has-text("Braiding Sweetgrass")', open: (page) => page.click('.db-view-tab:has-text("Kanban")') },
  { name: 'pdf', url: PDF, see: '.pdf-textlayer :text("The circuit")' },
  { name: 'whiteboard', url: '/whiteboards/board.whiteboard', see: 'canvas' },
  { name: 'handwriting', url: '/written-notes/pages.wnote', see: 'canvas' },
  { name: 'trash', url: '/trash', see: '.trash-title' },
  { name: 'graph', url: '/today', see: '.gg-count, .insert--map .foot', open: openGraph },
  { name: 'settings', url: '/today', see: `${SETTINGS} .appearance-section`, open: openAppearance },
  { name: 'phone', url: '/notes/Learning/Copper.md', see: '.ProseMirror table', width: 390 },
  { name: 'banner', url: '/notes/Learning/Garden log.md', see: '.asset-picker-preview img', open: chooseFlorence },
  { name: 'phone-banner', url: '/notes/Learning/Garden log.md', see: '.asset-picker-preview img', open: chooseFlorence, width: 390 },
];

const COPPER = '/notes/Learning/Copper.md';
const TRAIL_NOTE = '/notes/Inbox/Creek trail.md';
const LAMP_NOTE = '/notes/Projects/Active/Lamp/Desk lamp.md';
const selectWord = (page) => page.locator('.ProseMirror').getByText('Everything runs').dblclick({ position: { x: 20, y: 10 } });
const tapTab = (name) => (page) => page.locator(`.nb-tabs .tab:has-text("${name}")`).click();
/** Opens enough pages to fill the top of the book, a long name among them. */
const fillSlips = async (page) => {
  for (const url of [LAMP_NOTE, BOOKS, PDF, `/notes/Journal/Daily/${DAY}.md`, TRAIL_NOTE, COPPER]) {
    await page.goto(new URL(url, page.url()).href, { waitUntil: 'networkidle' });
  }
};
/** Stands in for the AI, with one earlier conversation. Returns the messages
 *  it is sent. */
async function fakeAi(page, answer = 'It softens.') {
  const asked = [];
  const day = Date.UTC(2026, 10, 15) / 1000;
  const all = [{
    id: 'c0', title: 'Which fern is this, with a small ear at the base of each leaflet?', model: 'm', created_at: day, updated_at: day,
    messages: [
      { role: 'user', content: '> Smooth stalk, leathery, each leaflet with a small ear at the base.\n\nWhich fern is this, with a small ear at the base of each leaflet?', context_notes: ['Inbox/Creek trail.md'] },
      { role: 'assistant', content: 'An evergreen fern with eared leaflets may be **Christmas fern**. Check for scales on the stalk.' },
      { role: 'user', content: 'What should I look for next time?' },
      { role: 'assistant', content: 'Turn a frond over:\n\n- only the leaflets near the tip carry spores\n- those are smaller than the rest' },
    ],
  }];
  await page.route('**/api/v1/ai/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/config')) return route.fulfill({ json: { provider: 'ollama', endpoint: 'x', model: 'm', options: null } });
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [] } });
    if (url.pathname.endsWith('/chat')) {
      const { conversation_id, content, context_notes } = request.postDataJSON();
      asked.push(content);
      all.find((c) => c.id === conversation_id).messages.push({ role: 'user', content, context_notes }, { role: 'assistant', content: answer });
      return route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ content: answer, done: true })}\n\n` });
    }
    const id = /conversations\/([^/]+)$/.exec(url.pathname)?.[1];
    if (id && request.method() === 'PUT') Object.assign(all.find((c) => c.id === id), request.postDataJSON());
    if (id) return route.fulfill({ json: all.find((c) => c.id === id) });
    if (request.method() === 'GET') return route.fulfill({ json: all.map(({ messages, ...c }) => ({ ...c, message_count: messages.length })) });
    all.unshift({ id: `c${all.length}`, title: '', model: 'm', messages: [], created_at: day, updated_at: day });
    return route.fulfill({ json: all[0] });
  });
  await page.reload({ waitUntil: 'networkidle' });
  return asked;
}
/** The menu of a folder in Contents, and something in it. */
const folderMenu = async (page, name, what) => {
  await page.hover(`.chapter__row:has-text("${name}")`);
  await page.click(`.chapter__row [aria-label="More for ${name}"]`);
  if (what) await page.click(`.page-menu__item:has-text("${what}")`);
};
/** Contents with the tree of all files. */
const openFiles = async (page) => {
  await tapTab('Contents')(page);
  await page.click('.contents__links button:has-text("All files")');
  await page.waitForSelector('.all-files .name-btn');
};
const openTalk = (then) => async (page) => {
  await fakeAi(page);
  if (await page.locator('.nb-bar').count()) await tapBar('Contents')(page);
  else await tapTab('Contents')(page);
  await page.click('.contents__links button:has-text("Conversations")');
  if (then) await page.click('.talk__line');
};
const slip = (button) => async (page) => {
  await page.click(button);
  await page.keyboard.type('Ask Ana about the kiln\nShe has a small one she may lend out in January.');
};
const tapFoot = (name) => (page) => page.click(`.nb-foot button:has-text("${name}")`);
/** What "More" above a note has. */
const noteMore = async (page, what) => {
  await page.click('.nb-actions button:has-text("More")');
  await page.click(`.page-menu__item:has-text("${what}")`);
};
/** A block of code from the "/" menu, at the end of the note. */
const addCode = async (page) => {
  await page.waitForSelector('.ProseMirror-focused');
  await page.waitForTimeout(300); // the cursor of last time is put back
  await page.locator('.ProseMirror p').first().click();
  await page.waitForTimeout(100); // faster than a hand, the editor still has the old place
  await page.keyboard.press('Control+End');
  await page.waitForTimeout(100);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/code');
  await page.waitForSelector('.insert-menu, .slash-menu');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.code-block-node-view');
  await page.keyboard.type('const heat = 400;');
};
const tapBar = (name) => (page) => page.locator(`.nb-bar button:has-text("${name}")`).click();


/** As with Side tabs → Hide in Settings. */
const hideTabs = async (page) => {
  await page.evaluate(() => localStorage.setItem('hnotes-notebook-side-tabs', 'off'));
  await page.reload({ waitUntil: 'networkidle' });
};
const openSection = (name) => async (page) => {
  await tapTab('Settings')(page);
  await page.locator('.section').filter({ has: page.getByText(name, { exact: true }) }).click();
};

const phoneMore = (name) => async (page) => {
  await tapBar('Contents')(page);
  await page.click(`.contents__links button:has-text("${name}")`);
};

/** What only the Notebook frame has. */
const BOOK_SCREENS = [
  { name: 'contents', url: COPPER, see: '.chapter__line', open: tapTab('Contents') },
  { name: 'contents-open', url: COPPER, see: '.chapters >> text=Garden log', open: async (page) => { await tapTab('Contents')(page); await page.click('.chapter__line:has-text("Learning")'); } },
  { name: 'folder-menu', url: COPPER, see: '.page-menu', open: async (page) => { await tapTab('Contents')(page); await folderMenu(page, 'Learning'); } },
  { name: 'contents-look', url: COPPER, see: '.folder-look .picture', open: async (page) => { await tapTab('Contents')(page); await folderMenu(page, 'Learning', 'Color'); } },
  { name: 'tab-menu', url: COPPER, see: '.page-menu', open: (page) => page.locator('.tab-slot:has-text("Learning")').click({ button: 'right' }) },
  { name: 'files', url: COPPER, see: '.all-files >> text=Garden log', open: (page) => openFiles(page) },
  { name: 'phone-contents-look', url: COPPER, see: '.folder-look .picture', width: 390, open: async (page) => { await tapBar('Contents')(page); await folderMenu(page, 'Learning', 'Color'); } },
  {
    name: 'today-both',
    url: COPPER,
    see: '.nb-page .today__recent',
    open: async (page) => {
      await tapTab('Today')(page);
      await page.click('button:has-text("Use both pages")');
    },
  },
  { name: 'conversations', url: COPPER, see: '.talk__line', open: openTalk(false) },
  { name: 'conversation', url: TRAIL_NOTE, see: '.talk__question', open: openTalk(true) },
  { name: 'margin-ask', url: COPPER, see: '.margin-ask[data-place="margin"] .margin-ask__start', open: (page) => fakeAi(page) },
  {
    name: 'margin-asking',
    url: TRAIL_NOTE,
    see: '.margin-ask[data-place="margin"] textarea',
    open: async (page) => {
      await fakeAi(page);
      await page.locator('.ProseMirror').getByText('The ferns on').hover();
      await page.click('.margin-ask__start');
      await page.keyboard.type('Is that usual?');
    },
  },
  {
    name: 'phone-margin-asking',
    url: COPPER,
    see: '.margin-ask[data-place="under"] textarea',
    width: 390,
    open: async (page) => {
      await fakeAi(page);
      await page.locator('.ProseMirror p').first().click();
      await page.click('.nb-foot [aria-label="Ask in the margin"]');
    },
  },
  { name: 'find', url: COPPER, see: '.find__row:has-text("Garden log")', open: (page) => page.fill('#nb-find', 'garden') },
  { name: 'both-pages', url: COPPER, see: 'button:has-text("Use one page")', open: (page) => page.click('button:has-text("Use both pages")') },
  { name: 'slips', url: '/notes/Projects/.Projects.md', see: '.slip:nth-child(5)', open: fillSlips },
  { name: 'phone-slips', url: '/notes/Projects/.Projects.md', see: '.slip:nth-child(5)', width: 390, open: async (page) => {
    await fillSlips(page);
    await page.locator('.slip--on').waitFor();
  } },
  { name: 'journal-page', url: `/notes/Journal/Daily/${DAY}.md`, see: '.calendar .day--on' },
  { name: 'margin', url: TRAIL_NOTE, see: '[data-margin] .chat-note__label' },
  { name: 'margin-both', url: TRAIL_NOTE, see: '[data-margin] .chat-note__label', open: (page) => page.click('button:has-text("Use both pages")') },
  { name: 'margin-picture', url: TRAIL_NOTE, see: '.image-toolbar', open: async (page) => {
    await page.click('.image-align-margin img');
    await page.locator('.image-toolbar').scrollIntoViewIfNeeded();
  } },
  { name: 'phone-margin', url: TRAIL_NOTE, see: '.chat-note__label', width: 390 },
  { name: 'headings', url: LAMP_NOTE, see: '.folder-page .outline__item:has-text("Circuit")' },
  { name: 'spread-headings', url: LAMP_NOTE, see: '.nb-outline .outline__item', open: (page) => page.click('button:has-text("Use both pages")') },
  {
    name: 'unfolded',
    url: '/notes/Projects/.Projects.md',
    see: '.entry:has-text("Desk lamp")',
    open: async (page) => {
      await page.click('.entry--folder:has-text("Active")');
      await page.click('.entry--folder:has-text("Lamp")');
    },
  },
  { name: 'writing', url: COPPER, see: '.format-menu', open: async (page) => { await page.locator('.ProseMirror').getByText('Quench').click(); await tapFoot('Format')(page); } },
  {
    name: 'writing-both',
    url: COPPER,
    see: '.ProseMirror-focused',
    open: async (page) => {
      await page.click('button:has-text("Use both pages")');
      await page.locator('.ProseMirror').getByText('Quench').click();
    },
  },
  { name: 'settings-editor', url: COPPER, see: '#new-picture-label', open: openSection('Editor') },
  { name: 'no-tabs', url: COPPER, see: '.chapters >> text=Garden log', open: async (page) => { await hideTabs(page); await page.click('.place:has-text("Contents")'); await page.click('.chapter__line:has-text("Learning")'); } },
  { name: 'phone-no-tabs', url: COPPER, see: '.ProseMirror table', width: 390, open: hideTabs },
  { name: 'folder-more', url: COPPER, see: '.page-menu', open: (page) => page.click('.folder-tools button:has-text("More")') },
  {
    name: 'phone-folder-more',
    url: COPPER,
    see: '.page-menu',
    width: 390,
    open: async (page) => {
      await page.click('.nb-back');
      await page.click('.folder-tools button:has-text("More")');
    },
  },
  {
    name: 'folder-drop',
    url: COPPER,
    see: '.drop__here',
    open: (page) =>
      page.evaluate(() => {
        const data = new DataTransfer();
        data.items.add(new File([''], 'a.md'));
        document.querySelector('.folder-page').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
      }),
  },
  { name: 'folder-overview', url: '/notes/Projects/.Projects.md', see: '.nb-page .planner .line' },
  { name: 'phone-folder-overview', url: '/notes/Projects/.Projects.md', see: '.nb-page .planner .line', width: 390 },
  { name: 'folder-look', url: COPPER, see: '.look', open: (page) => page.click('.folder-title__icon') },
  {
    name: 'phone-folder-look',
    url: COPPER,
    see: '.look',
    width: 390,
    open: async (page) => {
      await page.click('.nb-back');
      await page.click('.folder-title__icon');
    },
  },
  { name: 'journal-tools', url: `/notes/Journal/Daily/${DAY}.md`, see: '.journal-page .folder-tools' },
  { name: 'selected', url: LAMP_NOTE, see: '.selection-bar', open: selectWord },
  {
    name: 'insert',
    url: COPPER,
    see: '.insert-menu',
    open: async (page) => {
      await page.locator('.ProseMirror').getByText('Quench').click();
      await tapFoot('Insert')(page);
    },
  },
  { name: 'books', url: BOOKS, see: '.db-row-name:has-text("Understanding Wood")' },
  { name: 'row', url: BOOKS, see: '.row-page textarea', open: (page) => page.click('.db-row-name:has-text("Understanding Wood")') },
  { name: 'marks', url: PDF, see: '.marks :text("the coil keeps pushing")', open: (page) => page.click('button:has-text("Marks")') },
  { name: 'facing', url: PDF, see: '.page-wrap >> nth=1', open: (page) => page.click('button:has-text("Two pages")') },
  {
    name: 'kanban-row',
    url: BOOKS,
    see: '.row-page',
    open: async (page) => {
      await page.click('.db-view-tab:has-text("Kanban")');
      await page.click('.kanban-card:has-text("Understanding Wood")');
    },
  },
  { name: 'pen', url: '/written-notes/pages.wnote', see: '.wb-prop-bar', open: draw },
  { name: 'board-pen', url: '/whiteboards/board.whiteboard', see: '.wb-prop-bar', open: draw },
  { name: 'phone-database', url: BOOKS, see: '.db-row-name', width: 390 },
  { name: 'phone-row', url: BOOKS, see: '.row-page', width: 390, open: (page) => page.click('.db-row-name:has-text("Understanding Wood")') },
  { name: 'phone-pdf', url: PDF, see: '.pdf-textlayer :text("The circuit")', width: 390 },
  { name: 'phone-board', url: '/whiteboards/board.whiteboard', see: 'canvas', width: 390 },
  { name: 'figure', url: LAMP_NOTE, see: '.spread svg', open: openDiagram },
  { name: 'phone-journal', url: `/notes/Journal/Daily/${DAY}.md`, see: '.calendar .day--on', width: 390, open: (page) => page.click('.nb-back') },
  { name: 'phone-writing', url: LAMP_NOTE, see: '.format-menu', width: 390, open: async (page) => { await page.locator('.ProseMirror').getByText('Everything runs').click(); await tapFoot('Format')(page); } },
  { name: 'note-more', url: COPPER, see: '.page-menu', open: (page) => page.click('.nb-actions button:has-text("More")') },
  { name: 'phone-note-more', url: COPPER, see: '.page-menu', width: 390, open: (page) => page.click('.nb-actions button:has-text("More")') },
  { name: 'code', url: COPPER, see: '.code-block-node-view select', open: addCode },
  { name: 'phone-code', url: COPPER, see: '.code-block-node-view select', width: 390, open: addCode },
  { name: 'phone-headings', url: LAMP_NOTE, see: '.outline__item', width: 390, open: (page) => page.click('.nb-back') },
  {
    name: 'index-tag',
    url: COPPER,
    see: '.note:has-text("Desk lamp")',
    open: async (page) => {
      await tapTab('Index')(page);
      await page.click('.tag:has-text("electronics")');
      await page.click('button:has-text("More choices")');
    },
  },
  ...['Folders and tabs', 'Editor', 'Today', 'Security', 'API Keys', 'Plugins', 'Workspaces', 'Sync / Git', 'AI', 'AI Actions', 'Daily Notes', 'Web Clipper', 'About'].map((name) => ({
    name: `settings-${name.toLowerCase().replace(/\W+/g, '-')}`,
    url: COPPER,
    see: `.settings-page[aria-label^="${name}"] .settings-page__body :is(h2, h3)`,
    open: openSection(name),
  })),
  { name: 'phone-index', url: COPPER, see: '.tag__squares', width: 390, open: phoneMore('Index') },
  {
    name: 'phone-map',
    url: COPPER,
    see: '.insert--map .foot',
    width: 390,
    open: async (page) => {
      await phoneMore('Index')(page);
      await page.click('.tag:has-text("electronics")');
      await page.click('button:has-text("Show the map")');
    },
  },
  { name: 'phone-settings', url: COPPER, see: '.section:has-text("Security")', width: 390, open: phoneMore('Settings') },
  {
    name: 'phone-section',
    url: COPPER,
    see: '.settings-page .seg',
    width: 390,
    open: async (page) => {
      await phoneMore('Settings')(page);
      await page.click('.section:has-text("Editor")');
    },
  },
  { name: 'laptop', url: COPPER, see: '.folder-page', width: 1024, height: 700 },
  { name: 'wide', url: COPPER, see: '.folder-page', width: 1920, height: 1080 },
  { name: 'tablet', url: COPPER, see: '.nb-bar', width: 820, height: 1180 },
  { name: 'phone-folder', url: COPPER, see: '.folder-page', width: 390, open: (page) => page.click('.nb-back') },
  { name: 'phone-contents', url: COPPER, see: '.chapters >> text=Garden log', width: 390, open: async (page) => { await tapBar('Contents')(page); await page.click('.chapter__line:has-text("Learning")'); } },
  { name: 'phone-files', url: COPPER, see: '.all-files >> text=Garden log', width: 390, open: phoneMore('All files') },
  { name: 'today-lists', url: '/today', see: '.nb-page .today__recent', open: (page) => page.locator('.today__recent').evaluate((e) => e.scrollIntoView({ block: 'end' })) },
  { name: 'phone-today-lists', url: '/today', see: '.nb-page .today__recent', width: 390, open: (page) => page.locator('.today__recent').evaluate((e) => e.scrollIntoView({ block: 'end' })) },
  { name: 'phone-today', url: COPPER, see: '.nb-page .today__recent', width: 390, open: tapBar('Today') },
  { name: 'slip', url: COPPER, see: '.paper-slip textarea:focus', open: slip('.nb-new') },
  { name: 'phone-slip', url: COPPER, see: '.paper-slip textarea:focus', width: 390, open: slip('.nb-bar__new') },
  { name: 'find-create', url: COPPER, see: '.find__row--on:has-text("Create: Kiln notes")', open: (page) => page.fill('#nb-find', 'Kiln notes') },
  { name: 'phone-find', url: COPPER, see: '.nb-findsheet input:focus', width: 390, open: tapBar('Find') },
  { name: 'phone-conversation', url: TRAIL_NOTE, see: '.talk__question', width: 390, open: openTalk(true) },
];

async function openGraph(page) {
  await page.locator('button[aria-label*="graph" i], .nb-tabs .tab:has-text("Index")').first().click();
  await page.locator('.gg-count, .insert--map .foot').waitFor();
  if (await page.locator('.gg-count').count()) await page.waitForTimeout(5000); // Classic's map swims into place
}

async function draw(page) {
  await page.click('.wb-toolbar [aria-label="Pen"]');
  const box = await page.locator('canvas').last().boundingBox();
  await page.mouse.move(box.x + 200, box.y + 100);
  await page.mouse.down();
  for (let i = 0; i < 40; i++) await page.mouse.move(box.x + 200 + i * 6, box.y + 140 + Math.sin(i / 4) * 40);
  await page.mouse.up();
}

async function openDiagram(page) {
  await page.locator('.mermaid-embed svg').first().hover();
  await page.click('.mermaid-embed .open-figure');
}

/** Goes through a screen with the Tab key. Returns what is wrong with the
 *  places it stops at. */
async function tabThrough(page, most = 150) {
  const wrong = new Set();
  await page.evaluate(() => {
    // The first stop of all; otherwise Tab goes on from the last click.
    document.querySelector('.nb-skip').focus();
    window.__stops = [];
  });
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const again = window.__stops.at(-1) === el ? 'keeps the focus' : window.__stops.includes(el) ? 'round' : '';
      window.__stops.push(el);
      const box = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      const ring = (c) => (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || c.boxShadow !== 'none';
      const inside = box.width > 1 && box.height > 1 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
      const text = el.matches('input, textarea, [contenteditable]');
      const what = `${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).split(' ')[0]} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}"`;
      return { again, what, bad: !inside ? 'is off screen' : !ring(css) && !ring(getComputedStyle(el.parentElement)) && !text ? 'has no focus ring' : '' };
    });
    if (!stop || stop.again === 'round') break;
    if (stop.again) {
      wrong.add(`${stop.what} ${stop.again}`);
      break;
    }
    if (stop.bad) wrong.add(`${stop.what} ${stop.bad}`);
  }
  return [...wrong];
}

/** Uses the book: tabs, leaves, Find, turning pages, and a phone's swipes. */
async function checkBook(browser, origin, cookie, storage) {
  const problems = [];
  const [name, value] = cookie.split('=');
  const open = async (options) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
    await context.addCookies([{ name, value, url: origin }]);
    await context.addInitScript((kept) => {
      for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v);
    }, storage);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => problems.push(`book: script error: ${e.message}`));
    await page.goto(origin + COPPER, { waitUntil: 'networkidle' });
    return page;
  };
  /** Runs one step; a step that can't be done is a problem of its own. */
  const step = async (what, run) => {
    try {
      if ((await run()) === false) problems.push(`book: ${what}`);
    } catch (e) {
      const line = /layouts\.mjs:(\d+)/.exec(e.stack ?? '')?.[1];
      if (shots) {
        const all = browser.contexts().flatMap((c) => c.pages());
        await all.at(-1)?.screenshot({ path: path.join(shots, `failed-${problems.length}.png`) }).catch(() => {});
        if (all.length > 1) await all[0].screenshot({ path: path.join(shots, `failed-${problems.length}-first.png`) }).catch(() => {});
      }
      problems.push(`book: ${what}: ${e.message.split('\n')[0]}${line ? ` (line ${line})` : ''}`);
    }
  };
  const gone = (page, what) => page.locator(what).waitFor({ state: 'detached' });
  const at = (page, end) => page.waitForURL((u) => decodeURIComponent(u.pathname).endsWith(end));

  const page = await open({ viewport: { width: 1280, height: 860 } });
  for (const [name, url, prepare] of [
    ['a note', TRAIL_NOTE],
    ['Contents', COPPER, tapTab('Contents')],
    ['the look of a folder', COPPER, async (p) => { await tapTab('Contents')(p); await folderMenu(p, 'Learning', 'Color'); }],
    ['All files', COPPER, (p) => openFiles(p)],
    ['the menu of a tab', COPPER, (p) => p.locator('.tab-slot:has-text("Learning")').click({ button: 'right' })],
    ['Today', '/today'],
    ['a table', BOOKS],
    ['a board', BOOKS, (p) => p.click('.db-view-tab:has-text("Kanban")')],
    ['a PDF', PDF],
    ['handwriting', '/written-notes/pages.wnote'],
    ['the Index', COPPER, tapTab('Index')],
    ['Settings', COPPER, tapTab('Settings')],
    ['the journal', `/notes/Journal/Daily/${DAY}.md`],
  ]) {
    await step(`The Tab key goes through ${name}`, async () => {
      const walker = await open({ viewport: { width: 1280, height: 860 } });
      await walker.goto(origin + url, { waitUntil: 'networkidle' });
      await prepare?.(walker);
      await walker.waitForTimeout(300);
      for (const what of await tabThrough(walker)) problems.push(`Tab in ${name}: ${what}`);
      await walker.context().close();
    });
  }
  await step('Arrow keys go through the files, and the first Tab stop skips to the page', async () => {
    await openFiles(page);
    const on = () => page.evaluate(() => document.activeElement?.textContent?.trim());
    await page.locator('.all-files .name-btn:has-text("Inbox")').focus();
    await page.keyboard.press('ArrowRight');
    await page.locator('.all-files .name-btn:has-text("Creek trail")').waitFor();
    await page.keyboard.press('ArrowDown');
    if ((await on()) !== 'Creek trail') return false;
    await page.keyboard.press('ArrowLeft');
    if ((await on()) !== 'Inbox') return false;
    await page.keyboard.press('ArrowLeft');
    await gone(page, '.all-files .name-btn:has-text("Creek trail")');
    await page.keyboard.press('Escape');
    await gone(page, '.contents');
    await page.locator('.nb-skip').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.classList.contains('nb-right'));
    return (await page.title()) === 'Copper · hnotes';
  });
  await step('Contents opens beside the note, which can still be read, and Escape closes it', async () => {
    await page.click('.tab:has-text("Contents")');
    await page.waitForSelector('.nb-left .chapters');
    await page.locator('.ProseMirror').click({ trial: true });
    await page.keyboard.press('Escape');
    await gone(page, '.contents');
    return page.evaluate(() => document.activeElement?.textContent?.trim() === 'Contents');
  });
  await step('A conversation takes the place of Contents, and closing it shows the folder', async () => {
    await fakeAi(page);
    await page.click('.tab:has-text("Contents")');
    await page.click('.contents__links button:has-text("Conversations")');
    await page.waitForSelector('.leaf .talk');
    if ((await page.locator('section.leaf').count()) !== 1) await page.waitForFunction(() => document.querySelectorAll('section.leaf').length === 1);
    await page.click('.talk button:has-text("Back to the folder")');
    await gone(page, 'section.leaf');
    await page.unroute('**/api/v1/ai/**');
    await page.reload({ waitUntil: 'networkidle' });
  });
  await step('Next note opens the next note', async () => {
    await page.click('.nb-foot [aria-label="Next note"]');
    await at(page, 'Garden log.md');
    await page.locator('.ProseMirror').getByText('Beans are up.').waitFor();
    await page.waitForSelector('.ProseMirror-focused'); // or it takes the focus back from Find
  });
  await step('Find lists the page used before', async () => {
    await page.click('#nb-find');
    await page.waitForSelector('.find__row:has-text("Copper")');
  });
  await step('Enter opens the best match', async () => {
    await page.fill('#nb-find', 'copp');
    await page.keyboard.press('Enter');
    await at(page, 'Copper.md');
  });
  await step('A folder or a note chosen in Contents opens as from its tab', async () => {
    const shows = async (folder, end) => {
      await at(page, end);
      await gone(page, '.contents');
      await page.waitForSelector(`.folder-page__name:text-is("${folder}")`);
    };
    const pick = async (name) => {
      await page.click('.tab:has-text("Contents")');
      const folder = name === 'Projects' ? name : 'Learning';
      await page.click(`.chapter__line:has-text("${folder}")`);
      if (folder === name) await page.click(`[aria-label="Turn to ${name}"]`);
      else await page.locator(`.chapters .entry__name:text-is("${name}")`).click();
    };
    await pick('Projects');
    await shows('Projects', '.Projects.md');
    await page.click('.tab--folder:has-text("Learning")');
    await shows('Learning', '.Learning.md');
    await pick('Garden log');
    await shows('Learning', 'Garden log.md');
    await page.waitForSelector('.entry--on:has-text("Garden log")');
    // Chosen again while it is open already.
    await pick('Garden log');
    await shows('Learning', 'Garden log.md');
  });
  await step('Folders in Contents unfold one at a time, a month opens the journal there, and Back returns to Contents', async () => {
    await page.click('.tab:has-text("Contents")');
    await page.click('.chapter__line:has-text("Learning")');
    await page.click('.chapters .entry--folder:has-text("Reading")');
    await page.waitForSelector('.chapters .inside .entry');
    await page.click('.chapter__line:has-text("Journal")');
    await gone(page, '.chapters .entry--folder:has-text("Reading")');
    await page.click('.chapters .line');
    await page.waitForSelector('.journal-page .days__item');
    await gone(page, '.contents');
    await page.goBack();
    await page.waitForSelector('.chapters');
    await page.goBack();
    await gone(page, '.contents');
    await at(page, 'Garden log.md');
  });
  await step('A row beside a table takes the place of Contents', async () => {
    const table = await open({ viewport: { width: 1280, height: 860 } });
    await table.goto(origin + BOOKS, { waitUntil: 'networkidle' });
    await tapTab('Contents')(table);
    await table.waitForSelector('.nb-left .chapters');
    await table.click('.db-row-name:has-text("Understanding Wood")');
    await table.waitForSelector('.row-page textarea');
    await gone(table, '.contents');
    await table.context().close();
  });
  await step('Folders are made from the edge and from a folder, and the open page stays', async () => {
    const make = async (name, button) => {
      await page.click(button);
      await page.waitForSelector('.modal-dialog:has-text("older")');
      await page.locator('.modal-dialog input[type="text"]').first().fill(name);
      await page.keyboard.press('Enter');
      await gone(page, '.modal-dialog');
      await page.waitForSelector(`.toast-container:has-text("${name}")`);
      if (page.url() !== here) throw new Error(`went to ${page.url()}`);
    };
    let here = page.url();
    await make('Recipes', '.tab-new');
    await page.click('.toast-container button:has-text("Open")');
    await page.waitForSelector('.tab--folder.tab--on:has-text("Recipes")');
    await page.waitForSelector('.folder-page__name:text-is("Recipes")');
    here = page.url();
    await make('Bread', '.folder-tools [aria-label="New folder"]');
    await page.waitForSelector('.folder-page .entry--folder:has-text("Bread")');
    await page.click('.tab--folder:has-text("Learning")');
    await page.click('.entry:has-text("Copper")');
    await at(page, 'Copper.md');
  });
  await step('A status is marked by highlighting, not by a folder square', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + BOOKS, { waitUntil: 'networkidle' });
    const marks = await desk.locator('.db-select-pill').evaluateAll((all) =>
      all.map((e) => [getComputedStyle(e, '::before').content, getComputedStyle(e).backgroundColor]));
    if (!marks.length || marks.some(([square, wash]) => square !== 'none' || wash === 'rgba(0, 0, 0, 0)')) throw new Error(JSON.stringify(marks));
    await desk.context().close();
  });
  await step('A folder has the same count everywhere, and its own page lists nothing twice', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(`${origin}/notes/Projects/.Projects.md`, { waitUntil: 'networkidle' });
    await desk.waitForSelector('.nb-page .planner .line');
    if (await desk.locator('.planner .part__side:has-text("Folders")').count()) throw new Error('the folders are on both pages');
    const listed = await desk.locator('.folder-page .entry--folder:has-text("Active") .entry__about').innerText();
    await desk.click('button:has-text("Use both pages")');
    await desk.waitForSelector('.planner .part__side:has-text("Folders")');
    const about = await desk.locator('.planner li:has-text("Active")').last().innerText();
    if (!about.includes(`${listed} file`)) throw new Error(`the list says ${listed}, the page says ${about}`);
    await desk.click('button:has-text("Use one page")');
    await desk.context().close();
  });
  await step('Pages and folders are renamed and deleted from the lists, and a delete can be undone', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + COPPER, { waitUntil: 'networkidle' });
    const make = async (button, name) => {
      await desk.click(button);
      await desk.locator('.modal-dialog input[type="text"]').first().fill(name);
      await desk.keyboard.press('Enter');
      await gone(desk, '.modal-dialog');
    };
    const confirm = async () => {
      await desk.click('.modal-dialog button:has-text("Move to trash")');
      await gone(desk, '.modal-dialog');
    };
    await make('.folder-tools__note', 'Scrap');
    const entry = (name) => `.entry-row:has(.entry__name:text-is("${name}"))`;
    // Right click, then the button.
    await desk.locator(entry('Scrap')).click({ button: 'right' });
    await desk.click('.page-menu__item:has-text("Rename")');
    await desk.waitForFunction(() => document.querySelector('.modal-dialog input')?.value === 'Scrap');
    await desk.fill('.modal-dialog input', 'Offcut');
    await desk.keyboard.press('Enter');
    await desk.waitForSelector(entry('Offcut'));
    await desk.hover(entry('Offcut'));
    await desk.click(`${entry('Offcut')} .file-menu__button`);
    await desk.click('.page-menu__item:has-text("Move to trash")');
    await confirm();
    await gone(desk, entry('Offcut'));
    await desk.waitForSelector('.toast-container:has-text("Offcut")');
    await desk.click('.toast-container button:has-text("Undo")');
    await desk.waitForSelector(entry('Offcut'));
    // Opened from the list, then the Delete key.
    await desk.click(`${entry('Offcut')} .entry`);
    await at(desk, 'Offcut.md');
    await desk.keyboard.press('Delete');
    await desk.waitForSelector('.modal-dialog:has-text("Offcut")');
    await desk.waitForFunction(() => document.querySelector('.modal-dialog').contains(document.activeElement));
    await desk.keyboard.press('Escape');
    await gone(desk, '.modal-dialog');
    // While writing, the key only deletes text.
    await desk.click('.ProseMirror');
    await desk.keyboard.type('ab');
    await desk.keyboard.press('Backspace');
    if (await desk.locator('.modal-dialog').count()) throw new Error('asked while writing');
    // "More" above the page, with the last words still unsaved.
    await noteMore(desk, 'Move to trash');
    await confirm();
    await gone(desk, entry('Offcut'));
    await desk.waitForSelector('.folder-page__name:text-is("Learning")');
    await desk.waitForTimeout(2500);
    await desk.reload({ waitUntil: 'networkidle' });
    if (await desk.locator(entry('Offcut')).count()) throw new Error('the deleted page came back');
    // A folder, from its own page and from Contents.
    await make('.tab-new', 'Shed');
    await desk.click('.tab--folder:has-text("Shed")');
    await desk.click('.folder-tools [aria-label="More for Shed"]');
    await desk.click('.page-menu__item:has-text("Rename folder")');
    await desk.fill('.modal-dialog input', 'Barn');
    await desk.keyboard.press('Enter');
    await desk.waitForSelector('.folder-page__name:text-is("Barn")');
    await tapTab('Contents')(desk);
    await desk.focus('.chapter__line:has-text("Barn")');
    await desk.keyboard.press('Delete');
    await confirm();
    await gone(desk, '.chapter__line:has-text("Barn")');
    await gone(desk, '.tab--folder:has-text("Barn")');
    await desk.context().close();
  });
  await step('A menu in Contents opens at the pointer', async () => {
    await openFiles(page);
    const row = page.locator('.all-files .file-tree').getByText('Garden log').first();
    const box = await row.boundingBox();
    await row.click({ button: 'right', position: { x: 5, y: 5 } });
    const menu = await page.locator('.context-menu').first().boundingBox();
    await page.keyboard.press('Escape');
    await page.mouse.click(700, 5);
    return Math.abs(menu.x - box.x - 5) < 12;
  });
  await step('New note opens its window over the book', async () => {
    if (await page.locator('.contents').count()) await page.keyboard.press('Escape');
    await gone(page, '.contents');
    await page.click('.folder-tools button:has-text("New note")');
    const box = await page.locator('.modal-dialog').boundingBox();
    await page.waitForFunction(() => document.activeElement?.closest('.modal-dialog'));
    await page.keyboard.press('Escape');
    await gone(page, '.modal-dialog');
    return Math.abs(box.x + box.width / 2 - 640) < 5;
  });
  await step('A database takes both pages', async () => {
    await page.fill('#nb-find', 'parts');
    await page.keyboard.press('Enter');
    await at(page, 'parts');
    await gone(page, '.nb-left--shown');
    await page.fill('#nb-find', 'copper');
    await page.keyboard.press('Enter');
    await at(page, 'Copper.md');
    await page.waitForSelector('.ProseMirror-focused');
    await page.click('#nb-find');
    return (await page.locator('.find__row').first().innerText()).toLowerCase().startsWith('parts');
  });
  await step('A row opens on the left, and what is typed goes to that row', async () => {
    await page.goto(origin + BOOKS, { waitUntil: 'networkidle' });
    await page.click('.db-row-name:has-text("Sand County")');
    const notes = page.locator('.row-page textarea').last();
    await notes.fill('One line\nand another');
    await page.click('.db-row-name:has-text("Braiding")'); // before the pause that saves
    await page.waitForSelector('.row-page h2:has-text("Braiding")');
    if ((await notes.inputValue()) !== '') return false;
    await page.click('.db-row-name:has-text("Sand County")');
    await page.waitForFunction(() => [...document.querySelectorAll('.row-page textarea')].at(-1)?.value === 'One line\nand another');
    await page.waitForSelector('.db-row--open:has-text("and another")');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.db-row:has-text("Sand County"):has-text("and another")');
  });
  await step('A text of several lines keeps them when edited in the table', async () => {
    await page.locator('.db-row:has-text("Sand County") .db-cell-display').last().click();
    await page.locator('.db-row textarea').press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await page.click('.db-row-name:has-text("Sand County")');
    return (await page.locator('.row-page textarea').last().inputValue()).split('\n').length === 2;
  });
  await step('Escape folds a row away, a new row opens at its name, and deleting it closes it', async () => {
    await page.click('.row-page h2');
    await page.keyboard.press('Escape');
    await gone(page, '.row-page');
    await page.click('.db-btn--add-row');
    await page.waitForFunction(() => document.activeElement?.matches('.row-page textarea'));
    await page.keyboard.type('Walden');
    await page.waitForSelector('.db-row-name:has-text("Walden")');
    await page.click('.row-page__delete');
    await gone(page, '.row-page');
    await gone(page, '.db-row-name:has-text("Walden")');
  });
  await step('The folder can be shown beside a database and stays for the next page in it', async () => {
    await page.click('button:has-text("Show the left page")');
    await page.click('.folder-page .entry:has-text("Buck converters")');
    await page.waitForSelector('.pdf-textlayer :text("The circuit")');
    return page.locator('.folder-page').isVisible();
  });
  await step('A mark chosen on the left shows it in the PDF', async () => {
    await page.click('.pdf-toolbar button:has-text("Marks")');
    await page.click('.marks__go:has-text("the coil")');
    await page.waitForSelector('.anno-popover');
    await page.waitForSelector('.pdf-textlayer :text("When the switch opens")');
    await page.waitForFunction(() => document.querySelector('.page-input').value === '2');
  });
  await step('Two pages of a PDF face each other and turn together', async () => {
    await page.click('button:has-text("Two pages")');
    await gone(page, '.marks');
    await page.waitForFunction(() => document.querySelectorAll('.page-wrap').length === 2);
    await page.click('button:has-text("Turn page")');
    await page.waitForSelector('.pdf-textlayer :text("Short bursts")');
    await page.waitForSelector('.pdf-textlayer :text("Things to check")');
    if (!(await page.locator('button:has-text("Turn page")').isDisabled())) return false;
    await page.click('button:has-text("One page")');
  });
  await step('Paper is kept, and the canvas fills the page beside the folder', async () => {
    await page.goto(`${origin}/written-notes/pages.wnote`, { waitUntil: 'networkidle' });
    await page.selectOption('.paper select', 'dots');
    await page.locator('.wb-toolbar .status:has-text("Saved")').waitFor();
    await page.waitForTimeout(1500); // saved after a pause
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('.paper select')?.value === 'dots');
    await page.click('button:has-text("Show the left page")');
    await page.waitForFunction(() => {
      const wrap = document.querySelector('.wb-canvas-wrap');
      return Math.abs(wrap.clientWidth - wrap.querySelector('canvas').clientWidth) < 2;
    });
  });
  await step('Today opens as a page, beside a conversation too, and Back leaves it', async () => {
    await page.goto(`${origin}${COPPER}`, { waitUntil: 'networkidle' });
    await openTalk(true)(page);
    await page.unroute('**/api/v1/ai/**');
    await page.click('.tab:has-text("Today")');
    await at(page, '/today');
    await page.locator('.nb-page .today__title').waitFor();
    if (!(await page.locator('.leaf .talk__question').isVisible())) return false;
    await page.keyboard.press('Escape');
    await gone(page, 'section.leaf');
    await page.click('.tab:has-text("Settings")');
    await page.waitForSelector('.settings-page');
    await page.click('.tab:has-text("Today")');
    await gone(page, '.insert');
    if ((await page.locator('.today__title').count()) !== 1) return false;
    await page.goto(`${origin}${COPPER}`, { waitUntil: 'networkidle' });
    await page.click('.tab:has-text("Today")');
    await at(page, '/today');
    await page.goBack();
    await at(page, 'Copper.md');
  });
  await step('Folders can be moved, given a tab, a color and a picture, and keep them', async () => {
    const tabs = () => page.locator('.tab--folder').allInnerTexts();
    const before = await tabs();
    const last = before.at(-1);
    await page.click('.tab:has-text("Contents")');
    await folderMenu(page, last, 'Move up');
    await folderMenu(page, before[0], 'Tab on the edge');
    await page.click('.chapter__line:has-text("Learning")');
    await page.locator('.entry-row:has-text("Reading")').first().click({ button: 'right' });
    await page.click('.page-menu__item:has-text("Tab on the edge")');
    await folderMenu(page, 'Learning', 'Color');
    await page.click('.look [aria-label="Plum"]');
    await page.click('.look [aria-label^="The Storm"]');
    await page.waitForSelector('.look [aria-label="Plum"][aria-pressed="true"]');
    await page.waitForTimeout(800); // the settings are saved after a pause
    await page.goto(origin + COPPER, { waitUntil: 'networkidle' });
    const now = await tabs();
    const wanted = before.slice(1, -2).concat(last, before.at(-2));
    wanted.splice(wanted.indexOf('Learning') + 1, 0, 'Reading');
    const look = await page.evaluate(() => ({
      img: document.querySelector('.band__img').getAttribute('src'),
      drawn: document.querySelector('.band__img').naturalWidth,
      tab: document.querySelector('.tab--folder.tab--on').style.getPropertyValue('--tab-bg'),
    }));
    if (now.join() !== wanted.join()) throw new Error(`tabs are ${now.join()}, not ${wanted.join()}`);
    return look.img === '/art/windmill.webp' && look.drawn === 1200 && look.tab.includes('plum');
  });
  await step('The side tabs change a folder too: its menu, its color, and its place by dragging', async () => {
    const tabs = () => page.locator('.tab--folder').allInnerTexts();
    const here = page.url();
    const slot = (name) => page.locator(`.tab-slot[data-file="${name}"]`);
    const before = await tabs();
    const at = before.indexOf('Learning');
    const above = before[at - 1];
    // By the dots, and by a right click on the tab.
    await slot('Learning').hover();
    await slot('Learning').locator('.tab-more').click();
    await page.click('.page-menu__item:has-text("Move up")');
    await page.waitForFunction((n) => [...document.querySelectorAll('.tab--folder')].findIndex((t) => t.innerText === 'Learning') === n, at - 1);
    const box = await slot(above).boundingBox();
    await slot('Learning').dragTo(slot(above), { targetPosition: { x: 40, y: box.height - 4 } });
    await page.waitForFunction((n) => [...document.querySelectorAll('.tab--folder')].findIndex((t) => t.innerText === 'Learning') === n, at);
    if ((await tabs()).join() !== before.join()) throw new Error(`tabs are ${await tabs()}`);
    await slot(above).click({ button: 'right' });
    await page.click('.page-menu__item:has-text("Color")');
    await page.click('.folder-look [aria-label="Teal"]');
    await page.waitForFunction((n) => document.querySelector(`.tab-slot[data-file="${n}"]`).style.getPropertyValue('--tab-bg').includes('teal'), above);
    await page.keyboard.press('Escape');
    await gone(page, '.folder-look');
    return page.url() === here;
  });
  await step('A folder in Contents is dragged to another place', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + COPPER, { waitUntil: 'networkidle' });
    await tapTab('Contents')(desk);
    const names = () => desk.locator('.chapter__row[data-file] .chapter__name').allInnerTexts();
    const [first, second] = await names();
    const row = (name) => desk.locator(`.chapter__row[data-file="${name}"]`);
    await row(second).dragTo(row(first), { targetPosition: { x: 60, y: 4 } });
    await desk.waitForFunction((n) => document.querySelector('.chapter__name').innerText === n, second);
    await row(second).dragTo(row(first), { targetPosition: { x: 60, y: 34 } });
    await desk.waitForFunction((n) => document.querySelector('.chapter__name').innerText === n, first);
    await desk.waitForTimeout(800);
    await desk.context().close();
  });
  await step('A folder gets another icon from its own page, and its tab shows it', async () => {
    const drawn = () => page.locator('.tab--folder.tab--on svg').innerHTML();
    const before = await drawn();
    await page.click('.folder-title__icon');
    await page.click('.look [aria-label="leaf"]');
    await page.waitForSelector('.look [aria-label="leaf"][aria-pressed="true"]');
    await page.keyboard.press('Escape');
    await gone(page, '.look');
    if ((await drawn()) === before) throw new Error('the tab kept its icon');
    await page.goto(origin + COPPER, { waitUntil: 'networkidle' });
    return (await drawn()) !== before;
  });
  await step('A link has the color of the folder it goes to, or is dashed when there is no such note', async () => {
    const line = (name) => page.locator(`.nb-page a.wikilink:has-text("${name}")`).first().evaluate((e) => getComputedStyle(e).borderBottom);
    await page.waitForSelector('.nb-page a.wikilink');
    const there = await line('Garden log');
    if (!there.includes('solid')) throw new Error(there);
  });
  await step('A page picked in an unfolded folder leaves the left page as it is', async () => {
    await page.goto(`${origin}/notes/Projects/.Projects.md`, { waitUntil: 'networkidle' });
    await page.click('.entry--folder:has-text("Active")');
    await page.click('.entry--folder:has-text("Lamp")');
    await page.click('.entry:has-text("Desk lamp")');
    await at(page, 'Desk lamp.md');
    await page.waitForSelector('.entry--on:has-text("Desk lamp")');
    if ((await page.innerText('.folder-page__name')) !== 'Projects') return false;
    await page.click('.nb-head .trail__link:has-text("Lamp")');
    await page.waitForSelector('.folder-page__name:has-text("Lamp")');
  });
  await step('A subfolder unfolds in place, and the button beside it turns to it', async () => {
    await page.click('.tab--folder:has-text("Projects")');
    await page.waitForSelector('.folder-page__name:text-is("Projects")');
    if (await page.locator('.entry-open').count()) await page.click('.entry--folder:has-text("Active")');
    await gone(page, '.entry-open');
    await page.click('.entry--folder:has-text("Active")');
    await page.waitForSelector('.inside .entry');
    if ((await page.innerText('.folder-page__name')) !== 'Projects') return false;
    await page.click('[aria-label="Turn to Active"]');
    await page.waitForSelector('.folder-page__name:text-is("Active")');
    await page.click('.folder-page .trail__link:has-text("Projects")');
    await page.waitForSelector('.folder-page__name:text-is("Projects")');
    if (!(await page.locator('.entry--folder:has-text("Lamp")').count())) await page.click('.entry--folder:has-text("Active")');
    if (!(await page.locator('.entry:has-text("Desk lamp")').count())) await page.click('.entry--folder:has-text("Lamp")');
    await page.click('.entry:has-text("Desk lamp")');
    await at(page, 'Desk lamp.md');
  });
  await step('The pages used last stay along the top, in their places, also after a reload', async () => {
    const slips = () => page.locator('.slip').allInnerTexts();
    await page.click('.slip:has-text("Copper")');
    await at(page, 'Copper.md');
    await page.waitForSelector('.slip--on:has-text("Copper")');
    await page.waitForSelector('.folder-page__name:text-is("Learning")');
    const places = () => page.locator('.slip').evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().x)).join());
    const before = await slips();
    const placed = await places();
    await page.click('.slip:has-text("Desk lamp")');
    await page.waitForSelector('.slip--on:has-text("Desk lamp")');
    if ((await slips()).join() !== before.join()) throw new Error(`${before.join()} became ${(await slips()).join()}`);
    if ((await places()) !== placed) throw new Error(`moved from ${placed} to ${await places()}`);
    await page.click('.tab--today');
    await page.waitForSelector('.today__recent');
    await gone(page, '.slip--on');
    await page.reload({ waitUntil: 'networkidle' });
    if ((await slips()).join() !== before.join()) throw new Error('they are not the same after a reload');
    await page.click('.slip:has-text("Desk lamp")');
    await at(page, 'Desk lamp.md');
  });
  await step('A heading chosen on the left is scrolled to and marked', async () => {
    await page.click('.entry:has-text("Desk lamp")');
    await page.locator('.mermaid-embed .me-svg').waitFor();
    await page.click('.outline__item:has-text("The dimmer")');
    await page.waitForSelector('.outline__item--on:has-text("The dimmer")');
    const top = await page.evaluate(() => {
      const h = document.querySelector('.ProseMirror h3');
      return h.getBoundingClientRect().top - document.querySelector('.note-editor__content').getBoundingClientRect().top;
    });
    if (Math.abs(top - 16) > 4) throw new Error(`it is ${top}px from the top`);
    // Too close to the end to reach the top, but still the one chosen.
    await page.click('.outline__item:has-text("Bending the arm")');
    await page.waitForTimeout(200);
    if (!(await page.locator('.outline__item--on:has-text("Bending the arm")').count())) return false;
    await page.locator('.note-editor__content').evaluate((e) => (e.scrollTop = 0));
    await gone(page, '.outline__item--on:has-text("Bending the arm")');
  });
  await step('Down goes through the headings, and Enter puts the cursor at one', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(`${origin}/notes/Projects/Active/Lamp/Desk lamp.md`, { waitUntil: 'networkidle' });
    await desk.locator('.mermaid-embed .me-svg').waitFor();
    await desk.waitForSelector('.ProseMirror-focused');
    const scrolled = () => desk.locator('.note-editor__content').evaluate((e) => e.scrollTop);
    const on = (name) => desk.waitForFunction((n) => document.activeElement?.matches('.outline__item') && document.activeElement.textContent.trim() === n, name);
    await desk.keyboard.press('Control+`');
    await desk.waitForFunction(() => document.activeElement?.matches('.entry--on'));
    const start = await scrolled();
    for (const name of ['Parts', 'Circuit', 'The dimmer']) {
      await desk.keyboard.press('ArrowDown');
      await on(name);
    }
    if ((await scrolled()) !== start) throw new Error('the note scrolled before Enter');
    if (shots) await desk.screenshot({ path: path.join(shots, `${storage['hnotes-notebook-color']}-heading-keys.png`) });
    await desk.keyboard.press('Enter');
    await desk.waitForSelector('.ProseMirror-focused');
    await desk.waitForSelector('.outline__item--on:has-text("The dimmer")');
    await desk.waitForTimeout(150);
    const top = () => desk.evaluate(() => document.querySelector('.ProseMirror h3').getBoundingClientRect().top - document.querySelector('.note-editor__content').getBoundingClientRect().top);
    if (Math.abs((await top()) - 16) > 4) throw new Error(`the heading is ${await top()}px from the top`);
    if ((await desk.evaluate(() => getSelection().anchorNode?.parentElement.closest('h3')?.textContent.trim())) !== 'The dimmer') throw new Error('the cursor is elsewhere');
    // Space goes there and stays in the list.
    await desk.keyboard.press('Control+`');
    for (let n = 0; n < 4; n++) await desk.keyboard.press('ArrowDown');
    await desk.keyboard.press(' ');
    await desk.waitForSelector('.outline__item--on:has-text("Bending the arm")');
    await on('Bending the arm');
    await desk.context().close();
  });
  await step('Nothing moves when you start writing', async () => {
    const sizes = () => page.evaluate(() => ['.nb-head', '.nb-foot', '.note-editor__content', '.masthead', '.ProseMirror', '.nb-foot .foot__tools', '.nb-foot .foot__turn', '.nb-actions .nb-icon']
      .map((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return [sel, b.x, b.y, b.width, b.height].join(' '); }).join('\n'));
    const before = await sizes();
    await page.locator('.ProseMirror').getByText('Everything runs').click();
    if ((await sizes()) !== before) throw new Error((await sizes()).split('\n').filter((l) => !before.includes(l)).join('; '));
    await page.keyboard.press('Escape');
    if ((await sizes()) !== before) throw new Error('after Escape');
  });
  await step('Format changes the text at the cursor, by mouse and by keys, and Ctrl+B is only bold', async () => {
    const line = page.locator('.ProseMirror').getByText('Oil, twice.');
    await line.click();
    await tapFoot('Format')(page);
    await page.click('.format-menu [aria-label="Heading 3"]');
    await page.waitForSelector('.ProseMirror h3:has-text("Oil, twice.")');
    await gone(page, '.format-menu');
    await tapFoot('Format')(page);
    await page.waitForSelector('.format-menu [aria-label="Heading 3"][aria-checked="true"]');
    await page.keyboard.press('Escape');
    await gone(page, '.format-menu');
    await page.locator('.nb-foot button:has-text("Format")').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.ariaLabel === 'Heading 1');
    for (const key of ['ArrowRight', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
    await page.waitForSelector('.ProseMirror p:has-text("Oil, twice.")');
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Control+b');
    await page.keyboard.type(' Bold');
    await page.keyboard.press('Control+b');
    await page.waitForSelector('.ProseMirror strong:has-text("Bold")');
    if (await page.locator('.contents').count()) throw new Error('Contents opened');
    for (let n = 0; n < 5; n++) await page.keyboard.press('Backspace');
  });
  await step('Ctrl+\\ opens Contents at the folder, arrow keys go through it, and it gives the cursor back', async () => {
    const on = () => page.evaluate(() => document.activeElement?.textContent.trim());
    await page.locator('.ProseMirror').getByText('Oil, twice.').click();
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.activeElement?.matches('.chapter__line') && document.activeElement.textContent.includes('Projects'));
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.chapter__inside');
    await page.keyboard.press('ArrowDown');
    if (!(await on()).startsWith('Active')) throw new Error(await on());
    await page.keyboard.press('ArrowLeft');
    if (!(await on()).startsWith('Projects')) throw new Error(await on());
    await page.keyboard.press('ArrowLeft');
    await gone(page, '.chapter__inside');
    await page.keyboard.press('Control+\\');
    await gone(page, '.contents');
    await page.waitForSelector('.ProseMirror-focused');
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.keyboard.press('Control+\\');
    await desk.waitForFunction(() => document.activeElement?.matches('.chapter__line') && document.activeElement.textContent.includes('Learning'));
    await desk.keyboard.press('ArrowRight');
    await desk.waitForSelector('.chapter__inside .entry:has-text("Garden log")');
    while (!(await desk.evaluate(() => document.activeElement.textContent)).includes('Garden log')) await desk.keyboard.press('ArrowDown');
    await desk.keyboard.press('Enter');
    await at(desk, 'Garden log.md');
    await desk.context().close();
  });
  await step('Ctrl+` goes from the note to its folder, arrow keys to another note, and nothing moves', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    const on = () => desk.evaluate(() => document.activeElement?.querySelector('.entry__name, .chapter__name')?.textContent.trim() ?? document.activeElement?.className ?? '');
    const until = (name) => desk.waitForFunction((n) => document.activeElement?.querySelector('.entry__name, .chapter__name')?.textContent.trim() === n, name);
    const is = async (name) => { if ((await on()) !== name) throw new Error(`on ${await on()}, not ${name}`); };
    const press = async (...keys) => { for (const key of keys) await desk.keyboard.press(key); };
    const sizes = () => desk.evaluate(() => ['.nb-head', '.nb-foot', '.nb-left', '.folder-page', '.ProseMirror', '.entry--on'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [s, b.x, b.y, b.width, b.height].join(' '); }).join());
    await desk.locator('.ProseMirror').getByText('Quench straight away.').click();
    await desk.waitForTimeout(150);
    const before = await sizes();
    await press('Control+`');
    await until('Copper');
    if ((await sizes()) !== before) throw new Error('something moved');
    if (shots) await desk.screenshot({ path: path.join(shots, `${storage['hnotes-notebook-color']}-list-keys.png`) });
    // Back, by the same key and by Escape, to the same place in the text.
    await press('Control+`');
    await desk.waitForSelector('.ProseMirror-focused');
    await desk.waitForTimeout(100);
    await desk.keyboard.type('Zq');
    await desk.locator('.ProseMirror p:has-text("Quench"):has-text("Zq")').waitFor();
    await press('Control+`');
    await until('Copper');
    await press('Escape');
    await desk.waitForSelector('.ProseMirror-focused');
    await desk.waitForTimeout(100);
    await press('Backspace', 'Backspace');
    await desk.keyboard.type('Kept');
    // To the next note at once: what was typed is saved.
    await press('Control+`', 'ArrowDown');
    await is('Garden log');
    if (!desk.url().includes('Copper')) throw new Error('an arrow key opened a note');
    await press('Enter');
    await at(desk, 'Garden log.md');
    await desk.waitForSelector('.ProseMirror-focused');
    await press('Control+`');
    await until('Garden log');
    // Space looks, and stays in the list.
    await press('c', ' ');
    await at(desk, 'Copper.md');
    await desk.locator('.ProseMirror p:has-text("Quench"):has-text("Kept")').waitFor();
    await desk.waitForTimeout(300);
    await is('Copper');
    await press('Enter');
    await desk.waitForSelector('.ProseMirror-focused');
    await desk.waitForTimeout(100);
    for (let n = 0; n < 4; n++) await press('Backspace');
    await gone(desk, '.ProseMirror p:has-text("Kept")');
    // Headings of the open note, and out of the folder.
    await press('Control+`');
    await until('Copper');
    await press('ArrowRight');
    if (!(await desk.evaluate(() => document.activeElement.matches('.outline__item')))) await is('Copper'); // it has one heading only
    await until('Copper');
    await press('ArrowLeft');
    await desk.waitForFunction(() => document.activeElement?.matches('.chapter__line') && document.activeElement.textContent.includes('Learning'));
    // A letter only moves the highlight; Enter turns to the folder.
    await press('p');
    await until('Projects');
    if (!desk.url().includes('Copper')) throw new Error('a letter opened a folder');
    await press('Enter');
    await gone(desk, '.contents');
    await desk.waitForSelector('.folder-page__name:text-is("Projects")');
    await desk.waitForFunction(() => document.activeElement?.closest('.folder-page') && document.activeElement.matches('.entry'));
    await press('a');
    await until('Active');
    await press('ArrowRight', 'ArrowRight');
    await until('Lamp');
    await press('Enter');
    await desk.waitForSelector('.folder-page__name:text-is("Lamp")');
    await until('Desk lamp');
    await press('ArrowLeft');
    await desk.waitForSelector('.folder-page__name:text-is("Active")');
    await until('Lamp');
    await press('Enter');
    await until('Desk lamp');
    await press('Enter');
    await at(desk, 'Desk lamp.md');
    await desk.waitForSelector('.ProseMirror-focused');
    await desk.context().close();
  });
  await step('Right unfolds a folder at any depth without opening it, and Left goes up from everywhere', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    const until = (name) => desk.waitForFunction((n) => document.activeElement?.querySelector('.entry__name, .chapter__name')?.textContent.trim() === n, name);
    const press = async (...keys) => { for (const key of keys) await desk.keyboard.press(key); };
    const onPage = (name) => desk.waitForSelector(`.folder-page__name:text-is("${name}")`);
    // In Contents.
    await press('Control+\\', 'p');
    await until('Projects');
    await press('ArrowRight', 'ArrowRight');
    await until('Active');
    await press('ArrowRight', 'ArrowRight');
    await until('Lamp');
    await press('ArrowRight', 'ArrowRight');
    await until('Desk lamp');
    if (!desk.url().includes('Copper')) throw new Error('an arrow key opened a folder');
    await press('ArrowLeft');
    await until('Lamp');
    await press('ArrowLeft', 'ArrowLeft');
    await until('Active');
    await press('ArrowLeft', 'ArrowLeft');
    await until('Projects');
    await press('Control+\\');
    // An empty folder has a way out.
    await desk.click('.entry:has-text("Reading")');
    await press('ArrowRight');
    await until('Completed');
    await press('Enter');
    await onPage('Completed');
    await desk.waitForFunction(() => document.activeElement?.matches('.folder-tools__note'));
    await press('ArrowLeft');
    await onPage('Reading');
    await until('Completed');
    await press('ArrowLeft');
    await onPage('Learning');
    await until('Reading');
    // With the mouse the cursor goes to the list too, and stays there.
    await desk.click('.entry-open');
    await onPage('Reading');
    await desk.waitForTimeout(400);
    await until('Completed');
    await desk.click('.folder-page .trail__link:has-text("Learning")');
    await onPage('Learning');
    await desk.waitForTimeout(400);
    await until('Reading');
    await desk.click('.tab--folder:has-text("Projects")');
    await onPage('Projects');
    await desk.waitForTimeout(400);
    await until('Active');
    await desk.context().close();
  });
  await step('Right unfolds the headings of a note that is not open, in Contents and in a folder', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    const until = (name) => desk.waitForFunction((n) => (document.activeElement?.querySelector('.entry__name, .chapter__name') ?? document.activeElement)?.textContent.trim() === n, name);
    const press = async (...keys) => { for (const key of keys) await desk.keyboard.press(key); };
    const there = async () => {
      await at(desk, 'Desk lamp.md');
      await desk.waitForSelector('.outline__item--on:has-text("The dimmer")');
      await desk.waitForTimeout(500);
      const top = await desk.evaluate(() => document.querySelector('.ProseMirror h3').getBoundingClientRect().top - document.querySelector('.note-editor__content').getBoundingClientRect().top);
      if (Math.abs(top - 16) > 6) throw new Error(`the heading is ${top}px from the top`);
    };
    await press('Control+\\', 'p');
    await until('Projects');
    for (const name of ['Active', 'Lamp', 'Desk lamp']) {
      await press('ArrowRight', 'ArrowRight');
      await until(name);
    }
    await press('ArrowRight');
    await desk.waitForSelector('.contents .outline__item:has-text("Finish")');
    if (shots) await desk.screenshot({ path: path.join(shots, `${storage['hnotes-notebook-color']}-contents-headings.png`) });
    if (!desk.url().includes('Copper')) throw new Error('Right opened the note');
    if (await desk.locator('.outline__item--on').count()) throw new Error('a heading of a closed note is marked');
    await press('ArrowRight');
    await until('Parts');
    await press('ArrowLeft');
    await until('Desk lamp');
    await press('ArrowLeft');
    await gone(desk, '.contents .outline__item');
    await until('Desk lamp');
    await press('ArrowRight');
    await desk.waitForSelector('.contents .outline__item');
    await press('ArrowDown', 'ArrowDown', 'ArrowDown');
    await until('The dimmer');
    await press('Enter');
    await there();
    await gone(desk, '.contents');
    await desk.waitForSelector('.ProseMirror-focused');
    // From the open note Left goes up at once, and its headings stay.
    await press('Control+`');
    await until('Desk lamp');
    await press('ArrowLeft');
    await desk.waitForSelector('.folder-page__name:text-is("Active")');
    await until('Lamp');
    // In a folder: Space shows a heading and stays in the list.
    await press('ArrowRight', 'ArrowRight');
    await until('Desk lamp');
    await press('ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown');
    await until('The dimmer');
    await press(' ');
    await there();
    await until('The dimmer');
    // With the mouse.
    await desk.click('.entry-fold[data-own]');
    await gone(desk, '.outline__item');
    await desk.click('.entry-fold[data-own]');
    await desk.waitForSelector('.outline__item');
    // The same heading in Contents, with the note open already.
    await press('Control+\\');
    await desk.waitForSelector('.contents');
    await desk.context().close();
  });
  await step('Ctrl+` from a table and a PDF goes to Contents, and to the folder when that is beside it', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + BOOKS, { waitUntil: 'networkidle' });
    await desk.keyboard.press('Control+`');
    await desk.waitForFunction(() => document.activeElement?.matches('.contents :is(.entry, .chapter__line)'));
    await desk.keyboard.press('Control+`');
    await gone(desk, '.contents');
    await desk.goto(origin + PDF, { waitUntil: 'networkidle' });
    await desk.keyboard.press('Control+`');
    await desk.waitForFunction(() => document.activeElement?.closest('.contents, .folder-page'));
    await desk.context().close();
  });
  await step('The keys go through the days of the journal', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(`${origin}/notes/Journal/Daily/${DAY}.md`, { waitUntil: 'networkidle' });
    await desk.waitForSelector('.calendar .day--on');
    await desk.keyboard.press('Control+`');
    await desk.waitForFunction(() => document.activeElement?.matches('.day--on'));
    await desk.keyboard.press('ArrowDown');
    await desk.waitForFunction(() => document.activeElement?.matches('.days__item'));
    await desk.keyboard.press('ArrowUp');
    await desk.waitForFunction(() => document.activeElement?.matches('.day'));
    await desk.keyboard.press('ArrowRight');
    await desk.waitForFunction(() => document.activeElement?.matches('.day--today'));
    await desk.keyboard.press('ArrowLeft');
    await desk.waitForFunction(() => document.activeElement?.matches('.day--on'));
    await desk.keyboard.press('Enter');
    await desk.waitForSelector('.ProseMirror-focused');
    await desk.context().close();
  });
  await step('Deleting from the list with the keyboard goes on to the next line, and the keys are on one page', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.click('.folder-tools__note');
    await desk.locator('.modal-dialog input[type="text"]').first().fill('Aside');
    await desk.keyboard.press('Enter');
    await gone(desk, '.modal-dialog');
    await desk.waitForSelector('.entry:has-text("Aside")');
    await desk.keyboard.press('Escape');
    await desk.locator('.entry:has-text("Aside")').focus();
    const next = await desk.evaluate(() => { const all = [...document.querySelectorAll('.folder-page .entry')]; return all[all.indexOf(document.activeElement) + 1].textContent; });
    await desk.keyboard.press('Delete');
    await desk.click('.modal-dialog button:has-text("Move to trash")');
    await gone(desk, '.entry:has-text("Aside")');
    await desk.waitForFunction((t) => document.activeElement?.textContent === t, next);
    await desk.waitForTimeout(400);
    if ((await desk.evaluate(() => document.activeElement.textContent)) !== next) throw new Error('the highlight left the list');
    await desk.keyboard.press('Control+/');
    await desk.keyboard.type('keyboard');
    await desk.keyboard.press('Enter');
    await desk.waitForSelector('.keys-help kbd');
    await desk.waitForTimeout(400); // faded in
    if (shots) await desk.screenshot({ path: path.join(shots, `${storage['hnotes-notebook-color']}-keys-help.png`) });
    const bad = await inaccessible(desk);
    if (bad?.length) throw new Error(JSON.stringify(bad));
    await desk.keyboard.press('Escape');
    await gone(desk, '.keys-help');
    await desk.waitForFunction((t) => document.activeElement?.textContent === t, next);
    await desk.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    await desk.keyboard.press('Control+`');
    await desk.waitForFunction(() => document.activeElement?.matches('.folder-page .entry'));
    await desk.click('button:has-text("Use both pages")');
    await gone(desk, '.folder-page');
    await desk.keyboard.press('Control+`');
    await desk.waitForFunction(() => document.activeElement?.matches('.contents .chapter__line'));
    await desk.keyboard.press('Escape');
    await desk.click('button:has-text("Use one page")');
    await desk.context().close();
  });
  await step('The language of a code block is chosen from a list, or typed', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.fill('#nb-find', 'Some code');
    await desk.keyboard.press('Enter');
    await at(desk, 'Some code.md');
    await addCode(desk);
    const block = desk.locator('.code-block-node-view:has-text("const heat")');
    const list = block.locator('select');
    if ((await list.inputValue()) !== '') throw new Error('it has a language already');
    await list.selectOption({ label: 'JavaScript' });
    await block.locator('.hljs-keyword:text-is("const")').waitFor();
    await list.selectOption({ label: 'Other…' });
    await desk.waitForFunction(() => document.activeElement?.ariaLabel === 'Name of the language');
    await desk.keyboard.type('G Code');
    await desk.keyboard.press('Enter');
    await desk.waitForTimeout(1500); // saved after a pause
    await desk.reload({ waitUntil: 'networkidle' });
    if ((await list.inputValue()) !== 'gcode') throw new Error(await list.inputValue());
    await desk.context().close();
  });
  await step('Insert and "/" put things in the note, by mouse and by keys', async () => {
    await page.locator('.ProseMirror').getByText('Oil, twice.').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await tapFoot('Format')(page);
    await page.click('.format-menu [aria-label="Checklist"]');
    await page.keyboard.type('Second coat ');
    await tapFoot('Insert')(page);
    await page.keyboard.press('ArrowRight'); // from Summary box to Date
    await page.keyboard.press('Enter');
    await page.locator('.ProseMirror ul[data-type="taskList"]').getByText(String(new Date().getFullYear())).waitFor();
    await page.locator('.ProseMirror ul[data-type="taskList"]').getByText('Second coat').waitFor();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/tab');
    await page.waitForSelector('.insert-menu__item--selected:text-is("Table")');
    await page.keyboard.press('Enter');
    await page.locator('.ProseMirror table').waitFor();
    if (await page.locator('.insert-menu').count()) return false;
    if (await page.locator('.ProseMirror').getByText('/tab').count()) return false;
  });
  await step('The bar over selected text makes it bold, and quotes it in the chat', async () => {
    await page.locator('.note-editor__content').evaluate((e) => (e.scrollTop = 0));
    await selectWord(page);
    await page.click('.selection-bar [aria-label="Bold"]');
    await page.locator('.ProseMirror strong:text-is("Everything")').waitFor();
    await page.click('.selection-bar__ask');
    await page.waitForSelector('.leaf .talk');
    await page.keyboard.press('Escape');
    await gone(page, 'section.leaf');
  });
  await step('A diagram opens across the book and Escape goes back', async () => {
    await openDiagram(page);
    const [figure, book] = [await page.locator('.spread').boundingBox(), await page.locator('.nb-book').boundingBox()];
    await page.keyboard.press('Escape');
    await gone(page, '.spread');
    return Math.abs(figure.width - book.width) < 2;
  });
  await step('Tags are edited from the line under the title', async () => {
    await page.click('.masthead .details');
    await page.click('.masthead .add-tag');
    await page.keyboard.type('walnut');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.details__tag:text-is("walnut")');
  });
  await step('The Journal tab shows the calendar, and a day opens from it', async () => {
    await page.click('.tab:has-text("Journal")');
    await page.click('[aria-label="Month before"]');
    await page.click('.calendar .day--written');
    await at(page, `${DAY}.md`);
    await page.waitForSelector('.calendar .day--on');
    await page.locator('.ProseMirror').getByText('Frost on the boards.').waitFor();
  });
  await step('Today is started from the calendar', async () => {
    await page.click('.journal-page button:has-text("Start today")');
    await at(page, `${dayKey(TODAY)}.md`);
    await page.waitForSelector('.day--today.day--written.day--on');
    await page.goto(origin + COPPER, { waitUntil: 'networkidle' });
  });
  await step('Today has its sections in order, names beside them, room for the note and the tasks in sight', async () => {
    await page.click('.tab--today');
    await page.waitForSelector('.today__recent .line');
    const names = await page.locator('.part__name').evaluateAll((all) => all.map((e) => e.firstChild.textContent.trim() || e.children[0].textContent));
    if (names.join() !== 'Pinned,Open tasks,Active projects,Currently reading,Recently changed') throw new Error(names.join());
    const box = (sel) => page.locator(sel).first().boundingBox();
    const [name, list, note, planner] = [await box('.part__side'), await box('.part__body'), await box('.daily-embed__editor'), await box('.planner')];
    if (list.x < name.x + name.width || list.y > name.y + 5) throw new Error('the name is not beside its list');
    if (note.height < 150 || note.width < planner.width - 1) throw new Error(`the note is ${note.width} by ${note.height}`);
    const frame = await box('.nb-sheet');
    const task = await page.locator('.part__side:has-text("Open tasks")').locator('xpath=..').locator('li').last().boundingBox();
    if (task.y + task.height > frame.y + frame.height) throw new Error('the open tasks are below the edge of the page');
    await page.click('.daily-embed .ProseMirror');
    const writing = await box('.planner');
    if (Math.abs(writing.y - planner.y) > 1) throw new Error('the lists moved when writing started');
    await page.click('.part__folder:has-text("Active projects")');
    await page.waitForSelector('.folder-page__name:text-is("Active")');
    await page.goto(origin + COPPER, { waitUntil: 'networkidle' });
  });
  await step('The size of the folder pictures is chosen in Settings', async () => {
    const tall = async (size) => {
      await page.click('.tab--settings');
      await page.click('.section:has-text("Appearance")');
      await page.locator('[aria-labelledby="picture-size-label"] button', { hasText: size }).click();
      await page.click('.tab--settings');
      return (await page.locator('.band').boundingBox()).height;
    };
    const [small, medium, large] = [await tall('Small'), await tall('Medium'), await tall('Large')];
    if (!(small < medium && medium < large)) throw new Error(`${small}, ${medium}, ${large}`);
  });
  await step('Without side tabs, the folders are in Contents and the rest is under the book', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + COPPER, { waitUntil: 'networkidle' });
    const book = async () => (await desk.locator('.nb-book').boundingBox()).width;
    const before = await book();
    await openSection('Appearance')(desk);
    const choose = (what) => desk.locator('[aria-labelledby="side-tabs-label"] button', { hasText: what }).click();
    await choose('Hide');
    await gone(desk, '.nb-tabs');
    if ((await book()) < before + 90) throw new Error('the book did not get wider');
    await desk.click('.place:has-text("Today")');
    await at(desk, '/today');
    await desk.click('.place:has-text("Index")');
    await desk.waitForSelector('.insert--map');
    await desk.click('.place:has-text("Contents")');
    await desk.click('.chapter__line:has-text("Learning")');
    await desk.click('[aria-label="Turn to Learning"]');
    await desk.waitForSelector('.folder-page__name:text-is("Learning")');
    await desk.reload({ waitUntil: 'networkidle' });
    if (await desk.locator('.nb-tabs').count()) throw new Error('the tabs came back');
    await desk.click('.place:has-text("Settings")');
    await desk.locator('.section').filter({ has: desk.getByText('Appearance', { exact: true }) }).click();
    await choose('Show');
    await desk.waitForSelector('.nb-tabs .tab--folder');
    await desk.context().close();
  });
  await step('A slip is kept from anywhere, the open page stays, and undo gives the writing back', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + COPPER, { waitUntil: 'networkidle' });
    const said = (what) => desk.waitForSelector(`.toast-container:has-text("${what}")`);
    await desk.click('.nb-new');
    // Straight to writing. Closed halfway, it is still there.
    await desk.keyboard.type('Ask Ana');
    await desk.keyboard.press('Escape');
    await gone(desk, '.paper-slip');
    await desk.waitForFunction(() => document.activeElement?.classList.contains('nb-new'));
    await desk.reload({ waitUntil: 'networkidle' });
    await desk.click('.nb-new');
    await desk.keyboard.type(' about the kiln\nIn January');
    await desk.keyboard.press('Control+Enter');
    await gone(desk, '.paper-slip');
    await said('Kept in Inbox');
    await at(desk, 'Copper.md');
    await desk.click('.toast-container button:has-text("Undo")');
    await desk.waitForFunction(() => document.querySelector('.paper-slip textarea')?.value === 'Ask Ana about the kiln\nIn January');
    await desk.selectOption('.paper-slip select', 'Projects/Archived');
    await desk.click('.slip__keep');
    await said('Kept in Archived');
    await desk.click('.toast-container button:has-text("Open")');
    await at(desk, 'Projects/Archived/Ask Ana about the kiln.md');
    await desk.waitForSelector('.ProseMirror p:text-is("In January")');
    await desk.context().close();
  });
  await step("A slip for today's note joins what is being typed there", async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    const add = async (what) => {
      await desk.click('.nb-new');
      await desk.keyboard.type(what);
      await desk.click('.slip__place:has-text("Today")');
      await desk.keyboard.press('Control+Enter');
      await gone(desk, '.paper-slip');
    };
    await desk.click('.daily-embed .ProseMirror');
    await desk.keyboard.press('Control+End');
    await desk.keyboard.press('Enter');
    await desk.keyboard.type('Typed just now');
    await add('From a slip');
    await desk.waitForSelector('.daily-embed .ProseMirror p:text-is("From a slip")');
    await desk.waitForSelector('.daily-embed .ProseMirror p:text-is("Typed just now")');
    // The same with the note itself open.
    await desk.click('.daily-embed__open');
    await at(desk, `${dayKey(TODAY)}.md`);
    await desk.click('.ProseMirror p:text-is("From a slip")');
    await desk.keyboard.press('End');
    await desk.keyboard.type(', and more');
    await add('Second slip');
    await desk.waitForSelector('.ProseMirror p:text-is("Second slip")');
    await desk.waitForSelector('.ProseMirror p:text-is("From a slip, and more")');
    await desk.click('.toast-container button:has-text("Undo")');
    await gone(desk, '.ProseMirror p:text-is("Second slip")');
    await desk.waitForSelector('.ProseMirror p:text-is("From a slip, and more")');
    await desk.click('.paper-slip button:has-text("Throw away")');
    await desk.context().close();
  });
  await step('Find makes a note when there is none with that name', async () => {
    const desk = await open({ viewport: { width: 1280, height: 860 } });
    await desk.goto(origin + COPPER, { waitUntil: 'networkidle' });
    await desk.fill('#nb-find', 'Kiln notes');
    await desk.keyboard.press('Enter');
    await at(desk, 'Inbox/Kiln notes.md');
    await desk.waitForSelector('.ProseMirror-focused'); // or it takes the focus back from Find
    await desk.fill('#nb-find', 'kiln notes');
    await desk.waitForSelector('.find__row--on:has-text("Kiln notes")');
    if (await desk.locator('.find__row:has-text("Create")').count()) throw new Error('offers to make it again');
    await desk.context().close();
  });
  await step('Shuffle shows another picture', async () => {
    const src = () => page.locator('.band__img').getAttribute('src');
    const first = await src();
    await page.hover('.band');
    await page.click('.band__shuffle');
    return (await src()) !== first;
  });
  await step('A folder dragged above another in Contents takes its place', async () => {
    await openFiles(page);
    const row = (name) => page.locator('.all-files .tree-content .node-row', { hasText: name }).first();
    const target = await row('Journal').boundingBox();
    await row('Learning').dragTo(row('Journal'), { targetPosition: { x: 60, y: Math.round(target.height * 0.1) } });
    await page.waitForFunction(() => {
      const t = [...document.querySelectorAll('.tab--folder')].map((e) => e.innerText);
      return t.indexOf('Learning') < t.indexOf('Journal');
    });
  });
  await step("One of the user's own images can be a folder's picture", async () => {
    await page.click('.tab-slot[data-file="Learning"]', { button: 'right' });
    await page.click('.page-menu__item:has-text("Color")');
    await page.click('.look button:has-text("Your own picture")');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.modal-dialog [role="tabpanel"] button').first().click();
    await (await chooser).setFiles(path.join(here, '../public/art/florence.webp'));
    await gone(page, '.modal-dialog');
    await page.locator('.folder-look').focus();
    await page.keyboard.press('Escape');
    await gone(page, '.folder-look');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const img = document.querySelector('.band__img');
      return img?.getAttribute('src').startsWith('/api/v1/assets/') && img.naturalWidth === 1200;
    });
  });
  await step('The Index opens over the page, and choosing its tab again goes back', async () => {
    await page.goto(origin + COPPER, { waitUntil: 'networkidle' });
    await page.click('.tab:has-text("Index")');
    await page.waitForSelector('.tab--on:has-text("Index")');
    if (await page.locator('.ProseMirror').isVisible()) return false;
    await page.click('.tab:has-text("Index")');
    await gone(page, '.insert');
    await page.locator('.ProseMirror').waitFor();
  });
  await step("A tag's note opens, and Back returns to the Index, then to the first note", async () => {
    await page.click('.tab:has-text("Index")');
    await page.click('.tag:has-text("electronics")');
    await page.click('.note:has-text("Desk lamp")');
    await at(page, 'Desk lamp.md');
    await gone(page, '.insert');
    await page.goBack();
    await page.waitForSelector('.tag__squares');
    await page.goBack();
    await gone(page, '.insert');
    await at(page, 'Copper.md');
    await page.locator('.ProseMirror :text("Anneal the tube")').waitFor();
  });
  await step('A note chosen on the map opens', async () => {
    await page.click('.tab:has-text("Index")');
    await page.fill('.insert [type="search"]', 'garden');
    await page.selectOption('.insert .tools select', 'Learning');
    await page.click('button:has-text("More choices")');
    await page.waitForSelector('.foot:has-text("2 notes")');
    // The one the search colors.
    const spot = await page.waitForFunction(() => {
      const canvas = document.querySelector('.insert canvas');
      const { data, width } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === 0xf2 && data[i + 1] === 0xb5 && data[i + 2] === 0) {
          const box = canvas.getBoundingClientRect();
          return { x: box.x + ((i / 4) % width) / devicePixelRatio, y: box.y + Math.floor(i / 4 / width) / devicePixelRatio + 3 };
        }
      }
      return null;
    });
    const { x, y } = await spot.jsonValue();
    await page.mouse.click(x, y);
    await at(page, 'Garden log.md');
    await gone(page, '.insert');
  });
  await step('Settings takes the place of the Index, Contents that of Settings, and Escape goes back to the page', async () => {
    await page.click('.tab:has-text("Index")');
    await page.click('.tab:has-text("Settings")');
    await page.waitForSelector('.settings-page');
    if (await page.locator('.insert--map').count()) return false;
    await page.click('.tab:has-text("Contents")');
    await page.waitForSelector('.contents');
    await gone(page, '.settings-page');
    await page.keyboard.press('Escape');
    await gone(page, '.insert');
    await at(page, 'Garden log.md');
  });
  await step('Find leaves Settings, also for the page that was open under it', async () => {
    await page.click('.tab:has-text("Settings")');
    await page.fill('#nb-find', 'garden');
    await page.keyboard.press('Enter');
    await gone(page, '.insert');
    await page.locator('.ProseMirror :text("Beans are up.")').waitFor();
  });
  await step('Delete in Settings leaves the drawing under it alone', async () => {
    await page.goto(`${origin}/whiteboards/board.whiteboard`, { waitUntil: 'networkidle' });
    await draw(page);
    await page.click('.wb-toolbar [aria-label^="Select"]');
    const box = await page.locator('canvas').last().boundingBox();
    await page.mouse.click(box.x + 200 + 20 * 6, box.y + 140 + Math.sin(5) * 40);
    const inked = () => page.evaluate(() => {
      const c = document.querySelector('.wb-canvas-wrap canvas');
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      return new Set(data).size > 12;
    });
    await page.click('.tab:has-text("Settings")');
    await page.waitForSelector('.settings-page');
    await page.keyboard.press('Delete');
    await page.click('.tab:has-text("Settings")');
    await gone(page, '.insert');
    await page.waitForTimeout(300);
    return inked();
  });
  await step('Text typed just before switching layouts is kept', async () => {
    await page.goto(`${origin}/notes/Learning/Garden%20log.md`, { waitUntil: 'networkidle' });
    await page.locator('.nb-page .ProseMirror').getByText('Beans are up.').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' So are the peas.');
    await openAppearance(page);
    await page.click(`${SETTINGS} .scope-option:has-text("Classic")`);
    await page.waitForSelector('.app-sidebar');
    await page.locator('.ProseMirror').getByText('So are the peas.').waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.ProseMirror').getByText('Beans are up. So are the peas.').waitFor();
  });
  await page.context().close();

  // With animations on, on both kinds of window.
  for (const [what, options] of [
    ['book', { viewport: { width: 1280, height: 860 } }],
    ['phone', { viewport: { width: 390, height: 844 } }],
  ]) {
    const moving = await open({ ...options, reducedMotion: 'no-preference' });
    await step(`A leaf moves in and out on a ${what}`, async () => {
      await fakeAi(moving);
      await moving.locator('.tab:has-text("Contents"), .nb-bar button:has-text("Contents")').click();
      const animated = () => moving.evaluate(() => (document.querySelector('section.leaf')?.getAnimations().length ?? 0) > 0);
      await moving.click('.contents__links button:has-text("Conversations")');
      await moving.waitForSelector('section.leaf', { state: 'attached' });
      const into = await animated();
      await moving.waitForFunction(() => document.querySelector('section.leaf').getAnimations().length === 0);
      await moving.click('.talk__head > button');
      const out = await animated();
      await gone(moving, 'section.leaf');
      return into && out;
    });
    await moving.context().close();
  }

  // A question from Find, with a stand-in for the AI.
  const asking = await open({ viewport: { width: 1280, height: 860 } });
  let asked = [];
  await step('Enter asks the chat when no page has that name', async () => {
    asked = await fakeAi(asking);
    await asking.fill('#nb-find', 'why does heat help xyz');
    await asking.keyboard.press('Enter');
    await asking.locator('.leaf').getByText('It softens.').waitFor();
    return asked.length === 1 && asked[0] === 'why does heat help xyz';
  });
  await step('Ask, over selected text, asks about it in the margin', async () => {
    await asking.goto(origin + LAMP_NOTE, { waitUntil: 'networkidle' });
    await selectWord(asking);
    await asking.click('.selection-bar__ask');
    await asking.waitForFunction(() => {
      const field = document.querySelector('.margin-ask[data-place="margin"] textarea');
      return field && field === document.activeElement;
    });
    await asking.keyboard.press('Escape');
    await asking.waitForSelector('.margin-ask__start');
  });
  await step('An answer is kept beside the passage it is about, and stays in the file', async () => {
    await asking.goto(origin + TRAIL_NOTE, { waitUntil: 'networkidle' });
    await asking.locator('.ProseMirror').getByText('Smooth stalk').click({ clickCount: 3 });
    await asking.click('.selection-bar__ask');
    await asking.locator('.margin-ask textarea').pressSequentially('Is that rare?');
    asked.length = 0;
    await asking.keyboard.press('Enter');
    const kept = asking.locator('.ProseMirror > :has(> .callout[data-callout="chat"])').nth(2);
    await kept.getByText('It softens.').waitFor();
    if (!/^> Smooth stalk[^\n]*\n\nIs that rare\?\n\n\(Answer/.test(asked[0])) throw new Error(asked[0]);
    if (shots) await asking.screenshot({ path: path.join(shots, 'kept.png') });
    if ((await kept.locator('textarea').inputValue()) !== 'Is that rare?') return false;
    const [about, note] = [await asking.locator('.ProseMirror > p:has-text("Smooth stalk")').boundingBox(), await kept.boundingBox()];
    if (note.x < about.x + about.width) return false;
    const boxes = await asking.locator('.ProseMirror > :is(:has(> .callout), :has(> .image-align-margin))').evaluateAll((all) =>
      all.map((el) => el.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
    if (boxes.some((b, i) => i > 0 && b.top < boxes[i - 1].bottom)) return false;
    await asking.waitForTimeout(1500); // saved after a pause
    await asking.reload({ waitUntil: 'networkidle' });
    return (await asking.locator('textarea.chat-note__question').nth(2).inputValue()) === 'Is that rare?';
  });
  await step('Ask more opens the conversation as a page, and its last answer goes back in the margin', async () => {
    const answers = asking.locator('.callout[data-callout="chat"]');
    await answers.nth(2).locator('button:has-text("Ask more")').click();
    await asking.locator('.talk__title:text-is("Is that rare?")').waitFor();
    await asking.locator('.talk__answer').getByText('It softens.').waitFor();
    if (await asking.locator('.talk').getByText('(Answer in').count()) throw new Error('shows what is meant for the AI');
    await asking.fill('#talk-more', 'And in winter?');
    await asking.keyboard.press('Enter');
    await asking.locator('.talk__question:text-is("And in winter?")').waitFor();
    if (asked.at(-1) !== 'And in winter?') throw new Error(asked.at(-1));
    await asking.click('.talk button:has-text("Keep the last answer")');
    await asking.waitForFunction(() => document.querySelectorAll('.callout[data-callout="chat"]').length === 4);
    await asking.locator('.callout[data-callout="chat"]:has(textarea)').evaluateAll((all) => all.find((e) => e.querySelector('textarea').value === 'And in winter?').querySelectorAll('.chat-note__button')[1].click());
    await asking.waitForFunction(() => document.querySelectorAll('.callout[data-callout="chat"]').length === 3);
    // One that no conversation is known for starts a new one, with the answer.
    await asking.unroute('**/api/v1/ai/**');
    await asking.waitForTimeout(1200);
    asked = await fakeAi(asking);
    await answers.nth(2).locator('button:has-text("Ask more")').click();
    await asking.locator('.talk__answer').getByText('It softens.').waitFor();
    await asking.fill('#talk-more', 'Why?');
    await asking.keyboard.press('Enter');
    await asking.waitForFunction(() => document.querySelectorAll('.talk__answer').length === 1 && document.querySelector('.talk__question'));
    if (!asked[0].includes('> I asked: Is that rare?') || !asked[0].endsWith('\n\nWhy?')) throw new Error(asked[0]);
    await asking.click('.talk button:has-text("Back to the folder")');
    await gone(asking, 'section.leaf');
  });
  await step('A wide table uses the margin, unless an answer is in the way', async () => {
    const wide = await open({ viewport: { width: 1280, height: 860 } });
    await fakeAi(wide);
    const across = () => wide.evaluate(() => {
      const text = document.querySelector('.ProseMirror');
      return [...text.children].map((e) => e.getBoundingClientRect().right).reduce((a, b) => Math.max(a, b)) - (text.getBoundingClientRect().right - parseFloat(getComputedStyle(text).paddingRight));
    });
    await wide.waitForSelector('[data-margin]');
    const more = await across();
    await wide.context().close();
    return more > 100;
  });
  await step('A kept answer can be removed, and a picture moved out of the margin and back', async () => {
    const answers = asking.locator('.callout[data-callout="chat"]');
    await answers.nth(2).hover();
    await answers.nth(2).locator('button:has-text("Remove")').click();
    await asking.waitForFunction(() => document.querySelectorAll('.callout[data-callout="chat"]').length === 2);
    const picture = asking.locator('.image-wrapper');
    const inMargin = async () => {
      const text = await asking.locator('.ProseMirror > p:has-text("Smooth stalk")').boundingBox();
      return (await picture.boundingBox()).x > text.x + text.width;
    };
    if (!(await inMargin())) return false;
    await picture.locator('img').click();
    await asking.click('.image-toolbar button:has-text("Margin")');
    await asking.locator('.image-align-left').waitFor();
    await asking.waitForTimeout(100);
    if (await inMargin()) return false;
    await asking.click('.image-toolbar button:has-text("Margin")');
    await asking.locator('.image-align-margin').waitFor();
    await asking.waitForTimeout(100);
    return inMargin();
  });
  await step('Typing above moves the margin along, and a narrow window has none', async () => {
    const note = asking.locator('.ProseMirror > :has(> .callout)').nth(1);
    const before = (await note.boundingBox()).y;
    await asking.locator('.ProseMirror > p').first().click();
    await asking.waitForTimeout(300); // as a person would, or the picture is still selected
    await asking.keyboard.press('End');
    await asking.keyboard.type(' More of it, and then some more.'.repeat(8));
    if ((await note.boundingBox()).y < before + 20) throw new Error(`still at ${(await note.boundingBox()).y}, was ${before}`);
    await asking.setViewportSize({ width: 390, height: 844 });
    await asking.waitForFunction(() => !document.querySelector('[data-margin]'));
    const about = await asking.locator('.ProseMirror > p:has-text("The ferns")').boundingBox();
    const { y } = await note.boundingBox();
    if (y < about.y + about.height) throw new Error(`the answer is at ${y}, its paragraph ends at ${about.y + about.height}`);
  });
  await asking.context().close();

  const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const swipe = (from, to) =>
    phone.evaluate(([x0, x1]) => {
      const el = document.elementFromPoint(x0, 300);
      const fire = (type, x) => {
        const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: 300 });
        const list = type === 'touchend' ? [] : [t];
        el.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: list, changedTouches: [t] }));
      };
      fire('touchstart', x0);
      fire('touchend', x1);
    }, [from, to]);
  await step('A swipe right turns to the folder, a swipe left back', async () => {
    await swipe(80, 300);
    await phone.waitForSelector('.folder-page');
    await swipe(300, 80);
    await gone(phone, '.nb-left--shown');
  });
  await step('A note chosen in Contents turns to it', async () => {
    await phone.tap('.nb-bar button:has-text("Contents")');
    await phone.tap('.chapter__line:has-text("Learning")');
    await phone.locator('.chapters .entry:has-text("Garden log")').first().tap();
    await at(phone, 'Garden log.md');
    await gone(phone, '.nb-left--shown');
  });
  await step('On a phone, nothing of a note shows over the folder or Contents, and that one fills the width', async () => {
    // A title that stays in view has a layer of its own.
    const keepTitle = async () => {
      await phone.tap('.nb-actions button:has-text("More")');
      await phone.tap('.page-menu__item:has-text("Keep the title in view")');
    };
    await keepTitle();
    await phone.waitForSelector('.masthead.frozen');
    const over = (cover) =>
      phone.evaluate((sel) => {
        // elementFromPoint passes over what is inert, though it is drawn.
        const under = document.querySelector('.nb-right');
        under.inert = false;
        const box = document.querySelector('.nb-book').getBoundingClientRect();
        let found = null;
        for (let y = box.top + 4; y < box.bottom; y += 12)
          for (let x = 4; x < box.right - 2; x += 24) {
            const el = document.elementFromPoint(x, y);
            if (!el?.closest(sel)) found ??= `${el?.className} at ${x}, ${y}`;
          }
        under.inert = true;
        return found;
      }, cover);
    for (const [name, cover] of [['Contents', '.contents'], ['', '.nb-left']]) {
      const text = phone.locator('.ProseMirror p').first();
      const width = (await text.boundingBox()).width;
      if (name) await phone.tap(`.nb-bar button:has-text("${name}")`);
      else await phone.tap('.nb-back');
      await phone.waitForTimeout(400);
      const wrong = await over(cover);
      if (wrong) throw new Error(`over ${name || 'the folder'}: ${wrong}`);
      if ((await text.boundingBox()).width !== width) throw new Error(`the note changes width under ${name || 'the folder'}`);
      const right = await phone.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().right, cover);
      if (name && right !== 390) throw new Error(`${name} ends at ${right} of 390`);
      if (name) await phone.tap(`.nb-bar button:has-text("${name}")`);
      else await swipe(300, 80);
      await gone(phone, '.nb-left--shown');
      await gone(phone, '.contents');
    }
    await keepTitle();
    await gone(phone, '.masthead.frozen');
  });
  await step('On a phone, a slip turns to its page, and the slips scroll sideways', async () => {
    await phone.goto(`${origin}/notes/Learning/Garden log.md`, { waitUntil: 'networkidle' });
    await phone.tap('.nb-back');
    await gone(phone, '.slip--on');
    await phone.tap('.slip:has-text("Garden log")');
    await gone(phone, '.nb-left--shown');
    const slip = await phone.locator('.slip--on').boundingBox();
    if (slip.x < 0 || slip.x + slip.width > 390 || slip.height < 44) throw new Error(JSON.stringify(slip));
  });
  await step('On a phone there are no strips, and a page chosen in its folder opens', async () => {
    if (await phone.locator('.nb-tabs').count()) return false;
    const book = await phone.locator('.nb-book').boundingBox();
    if (book.width !== 390) throw new Error(`the book is ${book.width} wide`);
    await phone.tap('.nb-back');
    await phone.waitForSelector('.folder-page__name:has-text("Learning")');
    await phone.tap('.entry:has-text("Copper")');
    await at(phone, 'Copper.md');
    await gone(phone, '.nb-left--shown');
  });
  await step('On a phone, Settings turns from the list to a section and back, and closes', async () => {
    await phone.tap('.nb-bar button:has-text("Contents")');
    await phone.tap('.contents__links button:has-text("Settings")');
    await phone.tap('.section:has-text("Editor")');
    await phone.waitForSelector('.settings-page .seg');
    await swipe(80, 300);
    await phone.tap('.section:has-text("About")');
    await phone.tap('.insert__back');
    await phone.tap('.insert .insert__close');
    await gone(phone, '.insert');
    await at(phone, 'Copper.md');
  });
  await step('Find opens a page', async () => {
    await phone.tap('.nb-bar button:has-text("Find")');
    await phone.fill('#nb-find', 'garden');
    await phone.tap('.find__row:has-text("Garden log")');
    await at(phone, 'Garden log.md');
    await gone(phone, '.nb-findsheet');
  });
  await phone.context().close();
  await step('A note gets one of the artworks as its banner, and a second note uses the same copy', async () => {
    const banners = await open({ viewport: { width: 1280, height: 860 } });
    for (const url of ['/notes/Learning/Garden log.md', TRAIL_NOTE]) {
      await banners.goto(origin + url, { waitUntil: 'networkidle' });
      await chooseFlorence(banners);
      await banners.click('.modal-actions .btn-confirm');
      await banners.waitForFunction(() => {
        const img = document.querySelector('.note-banner__image');
        return img?.naturalWidth === 1200 && decodeURIComponent(img.src).includes('/.assets/images/florence.webp');
      });
      await gone(banners, '.asset-picker-tabs');
    }
    await banners.waitForTimeout(1500);
    await banners.reload({ waitUntil: 'networkidle' });
    await banners.waitForSelector('.note-banner__image');
    await banners.context().close();
  });
  await step('A new note gets a random picture when Settings say so', async () => {
    const top = await open({ viewport: { width: 1280, height: 860 } });
    await openSection('Editor')(top);
    await top.click('[aria-labelledby="new-picture-label"] button:has-text("Artwork")');
    await top.waitForTimeout(1000);
    await top.goto(origin + COPPER, { waitUntil: 'networkidle' });
    await top.click('.folder-page button:has-text("New note")');
    await top.locator('[role="dialog"] input, .modal input').first().fill('Pictured');
    await top.keyboard.press('Enter');
    await at(top, 'Pictured.md');
    await top.waitForFunction(() => document.querySelector('.note-banner__image')?.naturalWidth === 1200);
    await openSection('Editor')(top);
    await top.click('[aria-labelledby="new-picture-label"] button:has-text("Off")');
    await top.waitForTimeout(1000);
    await top.context().close();
  });
  await step('Files are uploaded and dropped into the folder on the left page, and More has the rest', async () => {
    const adding = await open({ viewport: { width: 1280, height: 860 } });
    const [chooser] = await Promise.all([adding.waitForEvent('filechooser'), adding.click('.folder-tools button:has-text("Upload")')]);
    await chooser.setFiles({ name: 'Solder.md', mimeType: 'text/markdown', buffer: Buffer.from('# Solder') });
    await adding.waitForSelector('.folder-page .entry:has-text("Solder")');
    await adding.click('.modal-dialog button:has-text("OK")');
    await gone(adding, '.modal-dialog');
    await adding.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(['# Rivets'], 'Rivets.md', { type: 'text/markdown' }));
      const list = document.querySelector('.folder-page__list');
      for (const type of ['dragover', 'drop']) list.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    await adding.waitForSelector('.folder-page .entry:has-text("Rivets")');
    await adding.click('.modal-dialog button:has-text("OK")');
    await gone(adding, '.modal-dialog');
    for (const type of ['database', 'whiteboard']) {
      await adding.click('.folder-tools button:has-text("More")');
      await adding.click(`.page-menu__item:has-text("New ${type}")`);
      await adding.locator('.modal-dialog input[type="text"]').first().fill(`Tubes ${type}`);
      await adding.locator('.modal-dialog .btn-confirm').click();
      await adding.waitForURL((u) => new RegExp(`^/${type}s/Learning/Tubes.${type}`, 'i').test(decodeURIComponent(u.pathname)));
      await adding.waitForSelector(type === 'database' ? '.nb-page .db-toolbar' : '.nb-page canvas');
      await adding.goto(origin + COPPER, { waitUntil: 'networkidle' });
    }
    await adding.waitForSelector('.folder-page .entry:has-text("tubes-database")');
    await adding.context().close();
  });
  return problems;
}

/** Opens the banner picker of the open note and chooses an artwork in it. */
async function chooseFlorence(page) {
  await page.locator('.ProseMirror').waitFor();
  if (await page.locator('.nb').count()) await noteMore(page, 'icture at the top');
  else await page.locator('button:has-text("Banner"), button[title*="banner" i], button[aria-label*="banner" i]').first().click();
  await page.click('.asset-picker-tab:has-text("Artwork")');
  await page.click('.artwork[aria-label^="View of Florence"]');
}

async function openWorkspaces(page) {
  await page.locator('button:has-text("Settings"), button[aria-label*="Settings" i]').first().click();
  await page.locator(`${SETTINGS} button:has-text("Workspaces")`).first().click();
  await page.waitForSelector('.workspace-section');
}

/** Managing a database's columns, and a note from a template. Runs last: it
 *  adds to the workspace in `root`. */
async function checkColumns(browser, origin, cookie, look, root) {
  const problems = [];
  const [name, value] = cookie.split('=');
  const shoot = (page, shot) => shots && page.screenshot({ path: path.join(shots, `${look.name}-${shot}.png`) });
  const run = async (what, viewport, check) => {
    const context = await browser.newContext({ viewport });
    try {
      await context.addCookies([{ name, value, url: origin }]);
      await context.addInitScript((s) => Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)), look.storage);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', (e) => problems.push(`${look.name}, ${what}: script error: ${e.message}`));
      await check(page);
    } catch (e) {
      problems.push(`${look.name}, ${what}: ${e.message.split('\n')[0]}`);
    }
    await context.close();
  };
  const desk = { width: 1280, height: 860 };
  await run('columns of a database', desk, async (page) => {
    await page.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    await page.evaluate(async (at) => {
      const call = async (url, body) => (await fetch(`/api/v1${url}${at}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })).json();
      const db = await call('/databases', { name: 'Orders', columns: [
        { name: 'Item', type: 'text' }, { name: 'Status', type: 'select', options: ['Ordered', 'Done'] },
      ] });
      await call(`/databases/${db.path}/rows`, { fields: { [db.schema.columns[0].id]: 'Brass knobs' } });
    }, `?root=${encodeURIComponent(root)}`);
    const task = page.locator('text=Brass knobs');
    await page.reload({ waitUntil: 'networkidle' });
    await task.first().waitFor();

    await page.goto(`${origin}/databases/orders`, { waitUntil: 'networkidle' });
    await page.click('.db-btn:has-text("Columns")');
    await page.click('.column-list-item:has-text("Item") [aria-label="Rename column"]');
    await page.fill('.column-rename-input', 'Part');
    await page.press('.column-rename-input', 'Enter');
    await page.waitForSelector('.column-list-name:text-is("Part")');
    await page.click('.column-list-item:has-text("Part") [title="Move down"]');
    await page.waitForSelector('.column-list-item:nth-of-type(2):has-text("Part")');
    const count = page.locator('.column-tasks input');
    if (!(await count.isChecked())) throw new Error('tasks are off to begin with');
    await shoot(page, 'columns');
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT');
    await count.uncheck();
    await saved;
    await page.reload({ waitUntil: 'networkidle' });
    await page.click('.db-btn:has-text("Columns")');
    if (await count.isChecked()) throw new Error('the choice about tasks was lost');
    if ((await page.locator('.column-list-name').allTextContents()).join() !== 'Status,Part') throw new Error('the columns are not as left');

    await page.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    await page.waitForSelector(':text("Recently changed")');
    // Its page may be listed; its row may not.
    if (await task.count()) throw new Error('its rows are still tasks');
  });
  await run('Side tabs on a phone', { width: 390, height: 844 }, async (page) => {
    if (!look.name.startsWith('notebook')) return;
    await page.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    await page.click('.nb-bar button:has-text("Contents")');
    await openAppearance(page);
    await page.waitForSelector('#picture-size-label');
    if (await page.locator('#side-tabs-label').count()) throw new Error('offers side tabs');
  });
  await run('a note from a template', desk, async (page) => {
    mkdirSync(path.join(root, '.assets/templates/notes'), { recursive: true });
    writeFileSync(path.join(root, '.assets/templates/notes/Checklist.md'), 'Sharpen the chisels first.\n');
    await page.goto(`${origin}/notes/Learning/Copper.md`, { waitUntil: 'networkidle' });
    if (look.name.startsWith('notebook')) {
      await page.locator('.folder-tools__note').first().click();
    } else {
      await page.click('[aria-label="Create new item"]');
      await page.click('.menu-item:has-text("New Note")');
    }
    await page.waitForSelector('.template-item');
    const windows = await page.locator('.modal-overlay').count();
    if (windows !== 1) throw new Error(`${windows} windows on top of each other`);
    await page.click('.template-item:has-text("Checklist")');
    await page.click('.modal-actions .btn-confirm');
    await page.waitForSelector('.ProseMirror :text("Sharpen the chisels first")');
  });
  return problems;
}

async function openAppearance(page) {
  await page.locator('button:has-text("Settings"), button[aria-label*="Settings" i]').first().click();
  await page.locator(`${SETTINGS} button:has-text("Appearance")`).first().click();
}

/** Clicks through Settings: to Notebook, dark, a reload, and back again. */
/** The warning about notes that go with the server's container. The server
 *  here isn't in one, so its answer is made up. */
async function checkStorageWarning(browser, origin, cookie, look) {
  const problems = [];
  const [name, value] = cookie.split('=');
  const answer = (route, risky) => {
    const folder = new URL(route.request().url()).searchParams.get('path');
    return route.fulfill({ json: { kept: !risky(folder), data_dir: '/tmp', data_dir_kept: true } });
  };
  const run = async (what, viewport, risky, check) => {
    const context = await browser.newContext({ viewport });
    try {
      await context.addCookies([{ name, value, url: origin }]);
      await context.addInitScript((s) => Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)), look.storage);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', (e) => problems.push(`storage warning: script error: ${e.message}`));
      await page.route('**/system/storage-check**', (route) => answer(route, risky));
      await page.goto(`${origin}/notes/Learning/Copper.md`, { waitUntil: 'networkidle' });
      await check(page, (shot) => shots && page.screenshot({ path: path.join(shots, `${look.name}-storage-${shot}.png`) }));
    } catch (e) {
      problems.push(`${look.name}, storage warning, ${what}: ${e.message.split('\n')[0]}`);
    }
    await context.close();
  };
  const NOTICE = '.storage-notice .storage-warning';
  for (const [size, viewport] of [['desk', { width: 1280, height: 860 }], ['phone', { width: 390, height: 844 }]]) {
    await run(`a workspace at risk, ${size}`, viewport, () => true, async (page, shot) => {
      await page.waitForSelector(NOTICE);
      await shot(size);
      for (const slip of await inaccessible(page, '.storage-notice')) problems.push(`${look.name}, storage warning: ${slip}`);
      const box = await page.locator(NOTICE).boundingBox();
      if (box.x < 0 || box.x + box.width > viewport.width) throw new Error('wider than the window');
      await page.click('.storage-notice button:has-text("Not now")');
      await page.waitForFunction((s) => !document.querySelector(s), NOTICE);
    });
  }
  await run('picking a folder', { width: 1280, height: 860 }, (folder) => folder !== '/tmp' && !folder.includes('hnotes-browser-test'), async (page, shot) => {
    await page.waitForTimeout(600);
    if (await page.locator('.storage-warning').count()) throw new Error('warns about a folder that is kept');
    const notice = await page.evaluate(() => document.querySelector('.storage-notice')?.getBoundingClientRect().height ?? 0);
    if (notice) throw new Error(`leaves an empty box of ${notice}px`);
    await openWorkspaces(page);
    await page.click('.create-btn');
    await page.fill('#workspace-root-input', '/');
    await page.waitForSelector('.workspace-form .storage-warning');
    await page.click('.choose-folder-btn');
    await page.waitForSelector('.dir-modal .storage-warning');
    await shot('picker');
    for (const slip of await inaccessible(page, '.dir-modal .storage-warning')) problems.push(`${look.name}, storage warning: ${slip}`);
    await page.click('.dir-modal button:has-text("Go to /tmp")');
    await page.waitForFunction(() => document.querySelector('.dir-current')?.textContent.trim() === '/tmp' && !document.querySelector('.dir-modal .storage-warning'));
    await page.click('.dir-select-btn');
    await page.waitForFunction(() => document.querySelector('#workspace-root-input')?.value === '/tmp' && !document.querySelector('.storage-warning'));
  });
  return problems;
}

/** The keyboard in Classic: the file tree, and the page with all shortcuts. */
async function checkClassicKeys(browser, origin, cookie, storage) {
  const problems = [];
  const [name, value] = cookie.split('=');
  const open = async (viewport, url) => {
    const context = await browser.newContext({ viewport });
    await context.addCookies([{ name, value, url: origin }]);
    await context.addInitScript((s) => Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)), storage);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => problems.push(`classic keys: script error: ${e.message}`));
    await page.goto(origin + url, { waitUntil: 'networkidle' });
    return page;
  };
  const step = async (what, run) => {
    try {
      await run();
    } catch (e) {
      problems.push(`classic keys: ${what}: ${e.message.split('\n')[0]}`);
    }
  };
  const page = await open({ width: 1280, height: 860 }, '/notes/Learning/Copper.md');
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const onLine = (text, p = page) => p.waitForFunction((t) => document.activeElement?.matches('.name-btn') && document.activeElement.textContent.trim() === t, text);
  const gone = (p, sel) => p.waitForFunction((q) => !document.querySelector(q), sel);
  /** Still so after what loads late has had its turn. */
  const stays = async (check) => {
    await check();
    await page.waitForTimeout(400);
    await check();
  };
  const at = (path) => page.waitForFunction((p) => decodeURIComponent(location.pathname).endsWith(p), path);

  await step('Ctrl+` goes from the note to its line and back to the same place', async () => {
    await page.waitForSelector('.ProseMirror-focused');
    await press('Control+End');
    await page.keyboard.type(' First');
    await press('Control+`');
    await onLine('Copper');
    await press('Control+`');
    await page.waitForSelector('.ProseMirror-focused');
    await page.keyboard.type(' second');
    await page.waitForSelector('.ProseMirror :text(" First second")');
    await press('Control+`', 'Escape');
    await page.waitForSelector('.ProseMirror-focused');
  });
  await step('Letters and arrows go through the tree, Space looks at a note, Enter goes into it', async () => {
    await press('Control+`', 'g');
    await onLine('Garden log');
    await at('/Copper.md');
    await press('Space');
    await at('/Garden log.md');
    await stays(() => onLine('Garden log'));
    await press('Enter');
    await page.waitForSelector('.ProseMirror-focused');
    await page.waitForTimeout(1000); // or it is the second letter of a name with g
    await press('Control+`', 'c', 'Enter');
    await at('/Copper.md');
    await page.waitForSelector('.ProseMirror-focused');
  });
  await step('Enter on a folder unfolds it and stays in the tree, Space folds it', async () => {
    await page.waitForTimeout(1000);
    await press('Control+`', 'p');
    await onLine('Projects');
    await press('Enter');
    await page.waitForFunction(() => document.activeElement.closest('[role="treeitem"]')?.ariaExpanded === 'true');
    await at('/.Projects.md');
    await stays(() => onLine('Projects'));
    await press('Space');
    await page.waitForFunction(() => document.activeElement.closest('[role="treeitem"]')?.ariaExpanded === 'false');
    await press('ArrowUp', 'ArrowUp');
  });
  await step('Delete is for the line the keyboard is on, and goes on to the next', async () => {
    const root = `?root=${encodeURIComponent((await (await page.request.get(`${origin}/api/v1/workspaces`)).json())[0].root_path)}`;
    for (const note of ['Learning/Aside.md', 'Learning/Asides.md']) await page.request.post(`${origin}/api/v1/notes${root}`, { data: { path: note, content: 'x\n' } });
    await page.goto(`${origin}/notes/Learning/Copper.md`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.ProseMirror-focused');
    await press('Control+`', 'a', 's', 'i');
    await onLine('Aside');
    await press('Delete');
    await page.waitForFunction(() => document.querySelector('.modal-dialog')?.textContent.includes('"Aside" will be moved'));
    await page.waitForFunction(() => document.activeElement?.closest('.modal-dialog'));
    await press('Escape');
    await onLine('Aside');
    await press('Delete');
    await page.click('.modal-dialog .btn-danger');
    await stays(() => onLine('Asides'));
    await at('/Copper.md');
    // The open one: another note takes its place, and the cursor stays.
    await press('Space');
    await at('/Asides.md');
    await press('Delete');
    await page.click('.modal-dialog .btn-danger');
    await stays(() => onLine('Copper'));
    await page.waitForFunction(() => !document.querySelector('.name-btn')?.textContent.includes('Asides'));
  });
  await step('A hidden sidebar comes back with Ctrl+`, and Ctrl+\\ in it returns to the note', async () => {
    await page.goto(`${origin}/notes/Learning/Copper.md`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.ProseMirror-focused');
    await press('Control+\\');
    await page.waitForSelector('.app-sidebar[inert]');
    await press('Control+`');
    await onLine('Copper');
    await press('Control+\\');
    await page.waitForSelector('.app-sidebar[inert]');
    await page.waitForSelector('.ProseMirror-focused');
    await press('Control+\\', 'Control+/');
    await page.keyboard.type('focus mode');
    await press('Enter');
    await page.waitForSelector('.focusbar');
    await press('Control+`');
    await onLine('Copper');
    await gone(page, '.focusbar');
    await press('Escape');
  });
  await step('The headings of the open note are under its line, and Enter puts the cursor at one', async () => {
    const onHeading = (name, p = page) => p.waitForFunction((n) => document.activeElement?.matches('.tree-heading') && document.activeElement.textContent.trim() === n, name);
    const marked = (name, p = page) => p.waitForSelector(`.tree-heading.on:has-text("${name}")`);
    const scrolled = () => page.locator('.note-editor__content').evaluate((e) => e.scrollTop);
    const load = async (p = page) => {
      await p.goto(origin + LAMP_NOTE, { waitUntil: 'networkidle' });
      await p.locator('.mermaid-embed .me-svg').waitFor();
      await p.waitForSelector('.ProseMirror-focused');
    };
    await load();
    await press('Control+`');
    await onLine('Desk lamp');
    const start = await scrolled();
    for (const name of ['Parts', 'Circuit', 'The dimmer']) {
      await press('ArrowDown');
      await onHeading(name);
    }
    if ((await scrolled()) !== start) throw new Error('the note scrolled before Enter');
    await press('Enter');
    await page.waitForSelector('.ProseMirror-focused');
    await marked('The dimmer');
    await page.waitForTimeout(150);
    const top = await page.evaluate(() => document.querySelector('.ProseMirror h3').getBoundingClientRect().top - document.querySelector('.note-editor__content').getBoundingClientRect().top);
    if (Math.abs(top - 16) > 4) throw new Error(`the heading is ${top}px from the top`);
    if ((await page.evaluate(() => getSelection().anchorNode?.parentElement.closest('h3')?.textContent.trim())) !== 'The dimmer') throw new Error('the cursor is elsewhere');
    // Space goes there and stays; Delete is not for a heading.
    await press('Control+`', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Space');
    await marked('Bending the arm');
    await onHeading('Bending the arm');
    if (shots) await page.screenshot({ path: path.join(shots, `${storage['theme-preference'] ?? 'classic'}-headings.png`) });
    await press('Delete');
    await page.waitForTimeout(200);
    if (await page.locator('.modal-dialog').count()) throw new Error('Delete on a heading asks to delete the note');
    // Left goes back to the note, Shift past the headings.
    await press('ArrowLeft');
    await onLine('Desk lamp');
    await press('Shift+ArrowDown');
    if (!(await page.evaluate(() => document.activeElement.matches('.name-btn')))) throw new Error('Shift+Down stops at a heading');
    await press('Shift+ArrowUp');
    await onLine('Desk lamp');
    // Space on the note's own line leaves them unfolded.
    await press('Space');
    await page.waitForSelector('.tree-heading');
    // Left goes up from the open note at once; the arrow folds its headings.
    await press('ArrowLeft');
    await onLine('Lamp');
    await page.waitForSelector('.tree-heading');
    await page.click('[aria-label="Hide headings"]');
    await gone(page, '.tree-heading');
    // Still so after a reload.
    await load();
    await press('Control+`'); // unfolds the folders around it
    await page.waitForSelector('[aria-label="Show headings"]');
    if (await page.locator('.tree-heading').count()) throw new Error('they unfold again after a reload');
    await press('ArrowRight');
    await page.waitForSelector('.tree-heading');
    await press('ArrowRight');
    await onHeading('Parts');
    await page.click('[aria-label="Hide headings"]');
    await gone(page, '.tree-heading');
    await page.click('[aria-label="Show headings"]');
    // The mouse, and reading on.
    await page.click('.tree-heading:has-text("Bending the arm")');
    await marked('Bending the arm');
    await page.locator('.note-editor__content').evaluate((e) => e.scrollTo(0, 0));
    await page.waitForFunction(() => !document.querySelector('.tree-heading.on')?.textContent.includes('Bending'));
    // Another note takes them away.
    await page.goto(`${origin}/notes/Learning/Copper.md`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.ProseMirror-focused');
    if (await page.locator('.tree-heading, [aria-label="Hide headings"]').count()) throw new Error('a note with one heading has a list');
    const phone = await open({ width: 390, height: 844 }, '/');
    await load(phone);
    await phone.keyboard.press('Control+`');
    await phone.waitForTimeout(400);
    if (shots) await phone.screenshot({ path: path.join(shots, 'classic-phone-headings.png') });
    await phone.click('.tree-heading:has-text("Finish")');
    await gone(phone, '.drawer-open');
    await phone.waitForTimeout(300);
    if (!(await phone.evaluate(() => [...document.querySelectorAll('.ProseMirror h2')].at(-1).getBoundingClientRect().top < innerHeight))) throw new Error('the phone does not go to the heading');
    await phone.context().close();
  });
  await step('Right unfolds the headings of a note that is not open, and Enter opens it at one', async () => {
    const onHeading = (name) => page.waitForFunction((n) => document.activeElement?.matches('.tree-heading') && document.activeElement.textContent.trim() === n, name);
    const reach = async (name) => { // no longer than the tree
      for (let n = 0; n < 30 && (await page.evaluate(() => document.activeElement.textContent.trim())) !== name; n++) await press('ArrowDown');
      await onLine(name);
    };
    const near = async (sel, from = '.note-editor__content') => {
      await page.waitForTimeout(500);
      const top = await page.evaluate(([s, f]) => document.querySelector(s).getBoundingClientRect().top - document.querySelector(f).getBoundingClientRect().top, [sel, from]);
      if (Math.abs(top - 16) > 6) throw new Error(`the heading is ${top}px from the top`);
    };
    const copper = async () => {
      await page.goto(`${origin}/notes/Learning/Copper.md`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.ProseMirror-focused');
      await press('Control+`');
      await onLine('Copper');
      await reach('Projects');
      await press('ArrowRight');
      await reach('Active');
      await press('ArrowRight');
      await reach('Lamp');
      await press('ArrowRight');
      await reach('Desk lamp');
    };
    await copper();
    if (await page.locator('.tree-heading').count()) throw new Error('unfolded by itself');
    await press('ArrowRight');
    await page.waitForSelector('.tree-heading:has-text("Finish")');
    await at('/Copper.md');
    if (await page.locator('.tree-heading.on').count()) throw new Error('a heading of a closed note is marked');
    await press('ArrowRight');
    await onHeading('Parts');
    await press('ArrowLeft');
    await onLine('Desk lamp');
    await press('ArrowLeft');
    await gone(page, '.tree-heading');
    await press('ArrowRight');
    await page.waitForSelector('.tree-heading');
    for (let n = 0; n < 3; n++) await press('ArrowDown');
    await onHeading('The dimmer');
    await press('Enter');
    await at('/Desk lamp.md');
    await page.waitForSelector('.ProseMirror-focused');
    await page.waitForSelector('.tree-heading.on:has-text("The dimmer")');
    await near('.ProseMirror h3');
    if ((await page.evaluate(() => getSelection().anchorNode?.parentElement.closest('h3')?.textContent.trim())) !== 'The dimmer') throw new Error('the cursor is elsewhere');
    // Space opens it there too, and stays on the heading.
    await copper();
    await press('ArrowRight');
    await page.waitForSelector('.tree-heading');
    for (let n = 0; n < 3; n++) await press('ArrowDown');
    await press('Space');
    await at('/Desk lamp.md');
    await page.waitForSelector('.tree-heading.on:has-text("The dimmer")');
    await stays(() => onHeading('The dimmer'));
    await near('.ProseMirror h3');
  });
  await step('Tables and PDFs are left and entered too', async () => {
    for (const [url, line] of [['/databases/parts', 'parts'], ['/pdfs/Learning/Reading/Buck converters.pdf', 'Buck converters']]) {
      await page.goto(origin + url, { waitUntil: 'networkidle' });
      await press('Control+`');
      await onLine(line);
      await press('Enter');
      await page.waitForFunction(() => document.activeElement?.closest('.app-content'));
    }
  });
  await step('The keys are on one page', async () => {
    await press('Control+/');
    await page.keyboard.type('keyboard');
    await press('Enter');
    await page.waitForSelector('.keys-help h4:text-is("In the file tree")');
    await page.waitForTimeout(400); // faded in
    if (shots) await page.screenshot({ path: path.join(shots, 'classic-keys-help.png') });
    // Only the window: the page behind it has old colors of its own.
    const bad = await inaccessible(page, '.keys-help');
    if (bad.length) throw new Error(JSON.stringify(bad));
    await press('Escape');
    await gone(page, '.keys-help');
  });
  await step('In a narrow window the drawer opens at the line, and closes on the way back', async () => {
    const phone = await open({ width: 390, height: 844 }, '/notes/Learning/Copper.md');
    await phone.waitForSelector('.ProseMirror-focused');
    await phone.keyboard.press('Control+`');
    await onLine('Copper', phone);
    await phone.keyboard.press('Control+`');
    await phone.waitForSelector('.ProseMirror-focused');
    await gone(phone, '.drawer-open');
    await phone.keyboard.press('Control+`');
    await onLine('Copper', phone);
    await phone.keyboard.press('Escape');
    await phone.waitForSelector('.ProseMirror-focused');
    await gone(phone, '.drawer-open');
    await phone.context().close();
  });
  if (shots && problems.length) await page.screenshot({ path: path.join(shots, 'classic-keys-problem.png') });
  await page.context().close();
  return problems;
}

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
  const pick = (label) => page.locator(`${SETTINGS} .scope-option:has-text("${label}")`).click();
  try {
    await page.goto(`${origin}/today`, { waitUntil: 'networkidle' });
    await openAppearance(page);
    await page.locator('.settings-modal .theme-option:has-text("Peaches")').click();
    await expect('Peaches', 'peaches');
    await pick('Notebook');
    await pick('Dark');
    await expect('Notebook, dark', 'notebook-dark');
    if (await page.locator(`${SETTINGS} .theme-option`).count()) {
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

async function fillWorkspace(base, dir, cookie, notebook) {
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
  for (const folder of ['Projects/Active', 'Projects/Active/Lamp']) {
    await call('POST', `/notes${at}`, { path: folder, is_folder: true }).catch(() => {}); // may come with the starter folders
  }
  mkdirSync(path.join(root, '.assets'), { recursive: true });
  writeFileSync(path.join(root, '.assets/windmill.png'), PICTURE);
  await call('POST', `/notes${at}`, { path: 'Projects/Active/Lamp/Desk lamp.md', content: LAMP });
  // Not in Classic, so its pictures can be compared with older ones.
  if (notebook) await call('POST', `/notes${at}`, { path: 'Inbox/Creek trail.md', content: TRAIL });
  await call('POST', `/notes${at}`, { path: `Journal/Daily/${DAY}.md`, content: 'Frost on the boards.\n' });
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
  const books = await call('POST', `/databases${at}`, {
    name: 'Reading list',
    path: 'Learning/Reading',
    columns: [
      { name: 'Title', type: 'text' },
      { name: 'Author', type: 'text' },
      { name: 'Status', type: 'select', options: ['Waiting', 'Reading', 'Finished'] },
      { name: 'Subject', type: 'multi_select', options: ['Making', 'Electronics', 'Nature'] },
      { name: 'Started', type: 'date' },
      { name: 'Notes', type: 'text' },
    ],
  });
  const ids = books.schema.columns.map((c) => c.id);
  for (const values of [
    ['The Art of Electronics', 'Paul Horowitz, Winfield Hill', 'Waiting', ['Electronics'], '', ''],
    ['Understanding Wood', 'R. Bruce Hoadley', 'Reading', ['Making', 'Nature'], '2026-12-02', 'Wood moves.\nMostly across the grain.'],
    ['Braiding Sweetgrass', 'Robin Wall Kimmerer', 'Finished', ['Nature'], '2026-03-02', ''],
    ['A Sand County Almanac', 'Aldo Leopold', 'Finished', ['Nature'], '', ''],
  ]) {
    await call('POST', `/databases/${books.path}/rows${at}`, { fields: Object.fromEntries(ids.map((id, i) => [id, values[i]])) });
  }
  const pdf = 'Learning/Reading/Buck converters.pdf';
  writeFileSync(path.join(root, pdf), makePdf(['The circuit', 'When the switch opens, the coil keeps pushing', 'Short bursts', 'Things to check']));
  const marked = { color: '#ffe066', created_at: 1, updated_at: 1 };
  await call('PUT', `/pdf-annotations${at}&pdf=${encodeURIComponent(pdf)}`, {
    annotations: [
      { ...marked, id: 'a', type: 'highlight', page: 2, comment: 'See [[Desk lamp]].', selected_text: 'the coil keeps pushing', text_range: { rects: [[0.5, 0.1, 0.88, 0.14]] } },
      { ...marked, id: 'b', type: 'note', page: 1, comment: 'Start here.', position: { x: 0.6, y: 0.3 } },
    ],
  });
  await call('POST', `/whiteboards${at}`, { name: 'Board' });
  await call('POST', `/written-notes${at}`, { name: 'Pages' });
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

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

/** Only the pictures (`screens`) or only the clicking through (`steps`), so
 *  the two can run side by side. Both when not given. */
const part = process.env.HNOTES_TEST_PART;

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** What a keyboard or screen reader user would trip over, by WCAG 2.2 AA. */
async function inaccessible(page, within = 'html') {
  await page.evaluate(AXE);
  const { violations } = await page.evaluate((sel) =>
    window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] }), within);
  return violations.flatMap(({ id, nodes }) =>
    nodes.map((n) => `${id}: ${n.target.join(' ')}${id === 'color-contrast' ? ` (${n.any[0]?.data?.contrastRatio}, needs ${n.any[0]?.data?.expectedContrastRatio})` : ''}`));
}

async function checkLook(browser, look) {
  const problems = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'hnotes-browser-test-'));
  let api = null;
  let web = null;
  try {
    api = await startBackend(dir);
    const cookie = await signIn(api.base);
    await fillWorkspace(api.base, dir, cookie, look.name.startsWith('notebook'));
    web = await serveApp(api.port);
    const origin = `http://127.0.0.1:${web.address().port}`;

    const screens = look.name.startsWith('notebook') ? [...SCREENS, ...BOOK_SCREENS] : SCREENS;
    for (const screen of part === 'steps' ? [] : screens) {
      const context = await browser.newContext({
        viewport: { width: screen.width ?? 1280, height: screen.height ?? 860 },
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
        if (notebook) for (const what of await inaccessible(page)) fail(what);
        if (shots) await page.screenshot({ path: path.join(shots, `${look.name}-${screen.name}.png`) });
      } catch (e) {
        fail(e.message.split('\n')[0]);
        if (shots) await page.screenshot({ path: path.join(shots, `${look.name}-${screen.name}-failed.png`) }).catch(() => {});
      }
      await context.close();
    }
    if (part !== 'screens') problems.push(...(await checkStorageWarning(browser, origin, cookie, look)));
    if (part !== 'screens' && look.name === 'notebook-light') problems.push(...(await checkBook(browser, origin, cookie, look.storage)));
    if (part !== 'screens' && look.name === 'classic') problems.push(...(await checkClassicKeys(browser, origin, cookie, look.storage)));
    if (part !== 'screens' && look.name === 'classic') problems.push(...(await checkSwitching(browser, origin, cookie)));
    if (part !== 'screens') problems.push(...(await checkColumns(browser, origin, cookie, look, path.join(dir, 'notes'))));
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
if (part && part !== 'screens' && part !== 'steps') throw new Error(`HNOTES_TEST_PART is screens or steps, not ${part}`);
const unknown = only?.filter((name) => !LOOKS.some((l) => l.name === name));
if (unknown?.length) throw new Error(`HNOTES_TEST_LOOKS has no look called ${unknown.join(', ')}`);
const looks = LOOKS.filter((l) => !only || only.includes(l.name));
const browser = await chromium.launch({ executablePath: process.env.HNOTES_TEST_BROWSER || undefined });
try {
  // Each look cleans up after itself, so let all finish even if one breaks.
  const results = await Promise.allSettled(looks.map((l) => checkLook(browser, l)));
  const problems = results.flatMap((r, i) =>
    r.status === 'fulfilled' ? r.value : [`${looks[i].name}: ${r.reason?.message ?? r.reason}`],
  );
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(`${looks.length} looks, ${SCREENS.length} screens each and ${BOOK_SCREENS.length} more in Notebook, ${problems.length} problems${part ? ` (${part} only)` : ''}`);
  process.exitCode = problems.length ? 1 : 0;
} finally {
  await browser.close();
}
