/* Google Drive backup, straight from this browser to the user's own Drive.
   The drive.file scope only reaches files this extension created, never the rest of the Drive.
   One file a day for each computer, in one folder, so computers never overwrite each other. */
(() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FOLDER = 'As Seen on Browser CSS';
  const NAME = 'as-seen-on-browser-css-backup-';
  const KEEP = 30;
  const STATE = 'google'; // storage key: { email, device, folder, lastBackupAt, error }

  const isConfigured = () => !!AsobConfig.GOOGLE_CLIENT_ID;
  const account = async () => (await chrome.storage.local.get(STATE))[STATE] || null;
  // Only while signed in, so that a backup finishing late cannot undo a sign-out.
  const update = async (patch) => {
    const acc = await account();
    if (acc) await chrome.storage.local.set({ [STATE]: { ...acc, ...patch } });
  };

  // Tokens stay in memory-only session storage and last about an hour.
  async function token(interactive, email) {
    const { gtoken } = await chrome.storage.session.get('gtoken');
    if (email && gtoken && gtoken.until > Date.now() + 60000) return gtoken.value;
    const state = crypto.randomUUID();
    const query = new URLSearchParams({
      client_id: AsobConfig.GOOGLE_CLIENT_ID, response_type: 'token',
      redirect_uri: chrome.identity.getRedirectURL(), scope: SCOPE, state
    });
    if (email) query.set('login_hint', email);
    if (!interactive) query.set('prompt', 'none');
    else if (!email) query.set('prompt', 'select_account');
    const back = await chrome.identity.launchWebAuthFlow({ url: `https://accounts.google.com/o/oauth2/v2/auth?${query}`, interactive });
    const answer = new URLSearchParams(new URL(back).hash.slice(1));
    const value = answer.get('access_token');
    if (answer.get('state') !== state || !value) throw new Error('Google sign-in did not finish.');
    if (!(answer.get('scope') || '').split(' ').includes(SCOPE)) {
      throw new Error('Google Drive was not ticked during sign-in. Sign in again and tick it.');
    }
    await chrome.storage.session.set({ gtoken: { value, until: Date.now() + (Number(answer.get('expires_in')) || 3000) * 1000 } });
    return value;
  }

  async function call(url, options = {}, interactive = false, retry = true) {
    const bearer = await token(interactive, (await account())?.email);
    const res = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${bearer}` } });
    if (res.status === 401 && retry) {
      await chrome.storage.session.remove('gtoken');
      return call(url, options, interactive, false);
    }
    if (!res.ok) throw new Error(`Google Drive answered with error ${res.status}.`);
    return res;
  }
  const json = async (...args) => (await call(...args)).json();
  const list = async (q) => (await json(`${API}/files?${new URLSearchParams({
    q, pageSize: '200', orderBy: 'modifiedTime desc', fields: 'files(id,name,modifiedTime)'
  })}`)).files || [];

  async function signIn() {
    const bearer = await token(true, null);
    const res = await fetch(`${API}/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${bearer}` } });
    if (!res.ok) throw new Error(`Google Drive answered with error ${res.status}.`);
    const { user } = await res.json();
    await chrome.storage.local.set({ [STATE]: { email: user.emailAddress, device: crypto.randomUUID().slice(0, 6) } });
  }

  async function signOut() {
    const { gtoken } = await chrome.storage.session.get('gtoken');
    await chrome.storage.session.remove('gtoken');
    await chrome.storage.local.remove(STATE);
    if (gtoken) fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: gtoken.value }) }).catch(() => {});
  }

  async function folder() {
    const acc = await account();
    const found = await list(`mimeType='application/vnd.google-apps.folder' and name='${FOLDER}' and trashed=false`);
    const id = found.find((f) => f.id === acc.folder)?.id || found[0]?.id || (await json(`${API}/files?fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' })
    })).id;
    if (id !== acc.folder) await update({ folder: id });
    return id;
  }
  const backups = async (dir) =>
    (await list(`'${dir}' in parents and trashed=false`)).filter((f) => f.name.startsWith(NAME));

  // Writes today's file for this computer and keeps its newest 30.
  async function write(text, interactive = false) {
    const acc = await account();
    if (!acc) throw new Error('Sign in with Google first.');
    await token(interactive, acc.email);
    const dir = await folder();
    const all = await backups(dir);
    const name = `${NAME}${new Date().toLocaleDateString('en-CA')}-${acc.device}.json`;
    const today = all.find((f) => f.name === name);
    if (today) {
      await call(`${UPLOAD}/${today.id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
    } else {
      const b = `b${crypto.randomUUID()}`;
      const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [dir] })}\r\n` +
        `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${b}--`;
      await call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
    }
    await update({ lastBackupAt: Date.now(), error: '' });
    for (const old of all.filter((f) => f !== today && f.name.endsWith(`-${acc.device}.json`)).slice(KEEP - 1)) {
      await call(`${API}/files/${old.id}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  // The newest backup from any computer, or null.
  async function newest() {
    const acc = await account();
    if (!acc) throw new Error('Sign in with Google first.');
    await token(true, acc.email);
    const [file] = await backups(await folder());
    return file ? { when: Date.parse(file.modifiedTime), text: await (await call(`${API}/files/${file.id}?alt=media`)).text() } : null;
  }

  globalThis.AsobDrive = { STATE, isConfigured, account, update, signIn, signOut, write, newest };
})();
