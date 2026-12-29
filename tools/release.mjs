/* Makes the two zips for the version in extension/manifest.json, and moves earlier ones to "old versions".
   as-seen-on-browser-css-X.zip: to unzip and load by hand. It keeps "key", which fixes the extension's ID.
   web-store/UPLOAD-THIS-X.zip:  for the Chrome Web Store, which gives out its own ID and refuses "key". */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..'), store = path.join(root, 'web-store'), old = path.join(root, 'old versions');
const { key, ...manifest } = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
fs.mkdirSync(old, { recursive: true });

function make(folder, prefix, content) {
  const name = `${prefix}${manifest.version}.zip`, zip = path.join(folder, name);
  for (const file of fs.readdirSync(folder)) {
    if (file !== name && file.startsWith(prefix) && /^\d+(\.\d+)*\.zip$/.test(file.slice(prefix.length))) {
      fs.renameSync(path.join(folder, file), path.join(old, file));
    }
  }
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'asob-'));
  fs.cpSync(path.join(root, 'extension'), stage, { recursive: true });
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(content, null, 2));
  fs.rmSync(zip, { force: true });
  const [cmd, args] = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-a', '-cf', zip, ...fs.readdirSync(stage)]]
    : ['zip', ['-qr', zip, '.']];
  execFileSync(cmd, args, { cwd: stage });
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(path.relative(root, zip));
}
make(root, 'as-seen-on-browser-css-', { ...manifest, key });
make(store, 'UPLOAD-THIS-', manifest);
