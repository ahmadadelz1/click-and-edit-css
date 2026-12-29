// Google Drive backup against a stand-in for Google. It proves the logic, not Google's side.
import test from 'node:test';
import assert from 'node:assert/strict';

const area = () => {
  const data = {};
  return { data, get: async (k) => (k in data ? { [k]: data[k] } : {}), set: async (o) => Object.assign(data, structuredClone(o)), remove: async (k) => { delete data[k]; } };
};
let files, rejectOnce, granted, flows;
const local = area(), session = area();
globalThis.chrome = {
  storage: { local, session },
  identity: {
    getRedirectURL: () => 'https://abc.chromiumapp.org/',
    launchWebAuthFlow: async ({ url, interactive }) => {
      const q = new URL(url).searchParams;
      flows.push({ interactive, prompt: q.get('prompt') });
      return `https://abc.chromiumapp.org/#state=${q.get('state')}&access_token=t${flows.length}&expires_in=3600&scope=${encodeURIComponent(granted)}`;
    }
  }
};
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
  if (rejectOnce) { rejectOnce = false; return reply({}, 401); }
  const u = new URL(url), id = u.pathname.split('/files/')[1];
  if (u.pathname.endsWith('/about')) return reply({ user: { emailAddress: 'a@b.c' } });
  if (method === 'DELETE') { files = files.filter((f) => f.id !== id); return reply({}); }
  if (method === 'PATCH') { files.find((f) => f.id === id).text = body; return reply({ id }); }
  if (method === 'POST') {
    const upload = u.pathname.startsWith('/upload');
    const meta = JSON.parse(upload ? body.split('\r\n\r\n')[1].split('\r\n--')[0] : body);
    const f = { ...meta, id: `f${files.length + 1}${Math.random()}`, text: upload ? body.split('\r\n\r\n')[2].split('\r\n--')[0] : null, modifiedTime: new Date().toISOString() };
    files.unshift(f);
    return reply({ id: f.id });
  }
  if (id) return reply(files.find((f) => f.id === id).text);
  const wantFolder = u.searchParams.get('q').includes('mimeType=');
  return reply({ files: files.filter((f) => !!f.mimeType === wantFolder) });
};

await import('../../extension/shared/config.js');
await import('../../extension/shared/drive.js');
const Drive = globalThis.AsobDrive;
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
test.beforeEach(async () => {
  files = []; flows = []; rejectOnce = false; granted = SCOPE;
  await local.remove('google'); await session.remove('gtoken');
});

test('writes one file a day and restores the newest', async () => {
  await Drive.signIn();
  await Drive.write('{"n":1}'); await Drive.write('{"n":"مرحبا"}');
  assert.equal(files.filter((f) => !f.mimeType).length, 1);
  assert.equal((await Drive.newest()).text, '{"n":"مرحبا"}');
  assert.equal(flows.length, 1, 'signs in once');
});
test('renews an expired token quietly', async () => {
  await Drive.signIn();
  rejectOnce = true;
  await Drive.write('{}');
  assert.deepEqual(flows.at(-1), { interactive: false, prompt: 'none' });
});
test('says so when Drive was not allowed at sign-in', async () => {
  granted = 'openid';
  await assert.rejects(Drive.signIn(), /not ticked/);
  assert.equal(await Drive.account(), null);
});
test('keeps 30 files from this computer and leaves other computers alone', async () => {
  await Drive.signIn();
  await Drive.write('{}');
  const { device } = await Drive.account(), dir = files.find((f) => f.mimeType).id;
  files = files.filter((f) => f.mimeType);
  for (let i = 0; i < 33; i++) files.push({ id: `m${i}`, name: `as-seen-on-browser-css-backup-2020-01-${i}-${device}.json`, parents: [dir] });
  files.push({ id: 'other', name: 'as-seen-on-browser-css-backup-2020-01-01-zzz.json', parents: [dir] });
  await Drive.write('{}');
  assert.ok(files.some((f) => f.id === 'other'));
  assert.equal(files.filter((f) => f.name.endsWith(`-${device}.json`)).length, 30);
});
