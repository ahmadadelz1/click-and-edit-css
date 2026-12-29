importScripts('shared/config.js', 'shared/model.js', 'shared/drive.js');

const KEEP_SCRIPT = 'keep-edits';
const ALARM = 'drive-backup';

// The click grants activeTab for this tab. Nothing may be awaited before open(), or Chrome forgets the click.
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.setOptions({ tabId: tab.id, path: `panel/panel.html?tab=${tab.id}`, enabled: true });
  chrome.sidePanel.open({ tabId: tab.id });
  chrome.runtime.sendMessage({ type: 'activated', tabId: tab.id }).catch(() => {}); // no panel open yet
});

/* Saved edits come back by themselves only on sites the user allowed.
   One registered script covers exactly the origins that were granted. Runs are queued so two cannot interleave. */
let syncing = Promise.resolve();
const syncKeepScript = () => (syncing = syncing.then(async () => {
  const matches = ((await chrome.permissions.getAll()).origins || []).filter((o) => /^(\*|https?):/.test(o) || o === '<all_urls>');
  const [existing] = await chrome.scripting.getRegisteredContentScripts({ ids: [KEEP_SCRIPT] });
  if (!matches.length) {
    if (existing) await chrome.scripting.unregisterContentScripts({ ids: [KEEP_SCRIPT] });
    return;
  }
  const script = {
    id: KEEP_SCRIPT, matches, js: ['shared/model.js', 'content/page.js'],
    allFrames: true, matchOriginAsFallback: true, runAt: 'document_start', persistAcrossSessions: true
  };
  await (existing ? chrome.scripting.updateContentScripts([script]) : chrome.scripting.registerContentScripts([script]));
}).catch((e) => console.error('Could not update the keep-edits script', e)));

chrome.runtime.onInstalled.addListener(syncKeepScript);
chrome.runtime.onStartup.addListener(syncKeepScript);
chrome.permissions.onAdded.addListener(syncKeepScript);
chrome.permissions.onRemoved.addListener(syncKeepScript);

// Google Drive backup: one upload about a minute after an edit, while signed in.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !Object.keys(changes).some((k) => k.startsWith(AsobModel.PREFIX))) return;
  if (!AsobDrive.isConfigured() || !(await AsobDrive.account())) return;
  if (!(await chrome.alarms.get(ALARM))) chrome.alarms.create(ALARM, { delayInMinutes: 1 });
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM || !(await AsobDrive.account())) return;
  try {
    await AsobDrive.write(AsobModel.makeBackup(AsobModel.docsIn(await chrome.storage.local.get(null))));
  } catch (e) {
    await AsobDrive.update({ error: `The last automatic backup did not go through. ${e.message}` });
  }
});
