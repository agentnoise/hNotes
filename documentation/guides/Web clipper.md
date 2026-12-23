# Web clipper

Save a web page as a note, straight from your browser. The clipper is a browser extension for Chrome and Firefox that sends the page to your hnotes server.

It isn't in the browsers' extension stores yet, so you build it from the source and load it yourself. In Firefox it has to be loaded again each time the browser starts.

## Install the extension

You need [Node.js](https://nodejs.org) and a copy of the [hNotes source](https://github.com/agentnoise/hNotes).

1. In a terminal, in the folder with the source, build it:

   ```bash
   cd web-clipper-extension
   npm install
   npm run build
   ```

2. Load the `web-clipper-extension/dist` folder:
   - **Chrome:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the folder.
   - **Firefox:** open `about:debugging`, click **This Firefox**, then **Load Temporary Add-on**, and pick `manifest.json` in the folder.

## Connect it to hnotes

1. In hnotes, go to **Settings → API Keys** and make a key with Read + Write access. Copy it: it's shown only once.
2. Click the extension's icon and then **Open Options**, or open the extension's options from the browser.
3. Fill in the address of your server and the key, and pick a workspace. Click **Refresh** if the list is empty. **Settings → Web Clipper** in hnotes shows the address to copy.
4. Click **Save**.

If your server only allows certain sites to connect (`cors_origins` in `config.yaml`), add the extension's ID under `cors_extension_ids` and restart the server. Chrome shows the ID on `chrome://extensions`, and Firefox on `about:debugging`.

## Clip a page

Click the extension's icon, or press `Ctrl+Shift+Y` (`Command+Shift+Y` on a Mac), and pick what to save:

| Button | What you get |
|---|---|
| Clip article | The main text of the page, without menus and other extras. If the clipper can't find one, the whole page |
| Clip selection | Only the text you selected, as a quote |
| Clip full page | Everything the page shows |

Headings, links, lists, tables and code keep their formatting. Pictures aren't copied: the note shows them from the website.

If you had selected text, **Clip article** and **Clip full page** also quote it at the top.

You can also select text, right-click and choose **Clip selection to hnotes**. The extension's icon shows ✓ when it's saved, or ! if it isn't. Point at the icon to read why.

Clipping a page twice makes two notes. A note is never replaced.

## Choose where clips go

**Settings → Web Clipper** in hnotes, for each workspace:

| Setting | Without it | What it does |
|---|---|---|
| Folder | The top of the workspace | Where clips go. A subfolder set in the extension's options goes first |
| File name | `{date}-{slug}` | `{slug}` is the page's title, `{domain}` the site, and `{datetime}` the date and time |
| Tags | None | Added to every clip |
| Add the page's address | On | Saved as the attribute `url` |
| Add when it was clipped | On | Saved as the attribute `clipped_at` |
| Put selected text as a quote | On | Above the text of the page |

## If it doesn't work

- **Set endpoint and API key in Options:** the address or the key is missing.
- **Could not reach server:** check that the address starts with `http://` or `https://` and opens in this browser. If it does, your server may not allow the extension: see the last step under "Connect it to hnotes".
- **Server responded 401:** the key is wrong or has been deleted. Make a new one with Read + Write access.
- **Workspace not found**, or **Server responded 404:** pick the workspace again in the options.
- **Clips land in the wrong folder:** check the subfolder in the extension's options.
- **Could not read any content from this page:** browsers don't let extensions read some pages, such as their own settings.

If your hnotes sits behind a login page of its own, such as one added by a proxy, the clipper has to be let through: see the server install guide.

## If you used the old plugin

The clipper used to be a plugin. Remove **Web Clipper** under **Settings → Plugins** if it's still there. Its settings were copied to **Settings → Web Clipper**.
