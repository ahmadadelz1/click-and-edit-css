/* Makes two zips in dist/, named by version: node tools/package.mjs
   folder: to unzip and load by hand. It keeps "key", which fixes the extension's ID.
   store: for the Chrome Web Store, which gives out its own ID and refuses "key". */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..'), dist = path.join(root, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
fs.mkdirSync(dist, { recursive: true });
for (const kind of ['folder', 'store']) {
  const stage = path.join(dist, kind), zip = path.join(dist, `as-seen-on-browser-css-${manifest.version}-${kind}.zip`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.rmSync(zip, { force: true });
  fs.cpSync(path.join(root, 'extension'), stage, { recursive: true });
  const { key, ...rest } = manifest;
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(kind === 'store' ? rest : { ...rest, key }, null, 2));
  const [cmd, args] = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-a', '-cf', zip, '-C', stage, '.']]
    : ['zip', ['-qr', zip, '.']];
  execFileSync(cmd, args, { cwd: stage });
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(path.relative(root, zip));
}
