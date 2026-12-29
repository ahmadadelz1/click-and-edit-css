# As Seen on Browser CSS

Click any part of a web page, restyle it without writing code, and keep or export the CSS. For Chrome and Edge. No server, no account, no ads, no tracking.

## Install from this folder

1. Download the repository and keep the `extension` folder somewhere permanent. The browser runs it from there, so don't move or rename it later.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Open any website and click the extension's icon, or press Alt+Shift+S.

Removing the extension deletes your saved edits. Use **Backup > Save backup file** first.

## What it does

- Pick any element and change its text, colors, background, spacing, size, border, shadow and layout, with a live preview
- Apply a change to one element or to all that look like it, on one page or the whole site
- Work inside embedded pages too, such as Google Tasks in Google Calendar. The browser asks for access to the inner site once
- Undo, redo, hide, and switch all edits off and on
- Load your edits on every visit, on the sites you allow
- Add your own CSS, then copy or download everything as a `.css` file
- Back up to a file, or to your own Google Drive once [sign-in is set up](web-store/SETUP-GOOGLE.md)

Not in this version: screen sizes, hover states, dragging on the page, elements inside web components, and AI editing.

## Permissions

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Edits the page you clicked the icon on |
| `sidePanel` | Shows the editor beside the page |
| `storage`, `unlimitedStorage` | Saves your edits in the browser |
| `identity`, `alarms` | Google sign-in and automatic Drive backup, only if you sign in |
| Websites (optional) | Asked one site at a time, to load your edits on every visit or to edit a site embedded in another |

See [PRIVACY.md](web-store/PRIVACY.md).

## Develop

There is no build step. After changing a file, click the reload arrow on the extension's card.

```sh
cd tools
npm install
npm test               # the logic, without a browser
npm run test:browser   # real Chrome with the extension loaded; CH=path picks another browser
npm run release        # makes the zips and moves earlier ones to "old versions"
```

| Where | What |
|---|---|
| `extension/` | The extension itself. The browser loads this folder |
| `web-store/` | Privacy policy, Google setup and the zip to upload |
| `tools/` | Tests, icons and the release script |
| `old versions/` | Earlier zips, kept on the computer only |
| `extension/shared/model.js` | The saved-edits format, CSS output and backup files |
| `extension/content/page.js` | Runs in the page: applies the CSS, picks elements, builds selectors |
| `extension/panel/` | The side panel. New properties go in `fields.js` |
| `extension/shared/drive.js` | Google Drive backup |

Every style change goes through `edit()` in `panel.js`, which validates, previews, saves and makes it undoable. AI editing should call it too.
